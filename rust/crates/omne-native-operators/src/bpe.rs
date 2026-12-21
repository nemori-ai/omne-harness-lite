//! Pure BPE token counting matching `js-tiktoken` 1.0.21 semantics bit-for-bit.

use base64::Engine as _;
use fancy_regex::Regex;
use foldhash::{HashMap, HashMapExt};
use std::cmp::Ordering;
use std::collections::BinaryHeap;
use std::sync::atomic::{AtomicI32, Ordering as AtomicOrdering};

#[derive(Clone, Copy, Debug)]
struct Part {
    start: usize,
    end: usize,
    prev: usize,
    next: usize,
    epoch: u32,
    alive: bool,
}

#[derive(Clone, Copy, Debug)]
struct Edge {
    left: usize,
    right: usize,
    left_epoch: u32,
    right_epoch: u32,
    rank: f64,
    left_start: usize,
}

impl PartialEq for Edge {
    fn eq(&self, other: &Self) -> bool {
        self.rank.to_bits() == other.rank.to_bits() && self.left_start == other.left_start
    }
}
impl Eq for Edge {}

impl Ord for Edge {
    fn cmp(&self, other: &Self) -> Ordering {
        other
            .rank
            .total_cmp(&self.rank)
            .then_with(|| other.left_start.cmp(&self.left_start))
    }
}
impl PartialOrd for Edge {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

const NONE_IDX: usize = usize::MAX;

/// Pure BPE merge counter over finite vocabulary ranks.
#[derive(Debug)]
pub(crate) struct BpeTable {
    ranks: HashMap<Vec<u8>, f64>,
    max_token_bytes: usize,
}

impl BpeTable {
    /// Parses a `js-tiktoken` `bpe_ranks` table (`! <base_rank> <b64_1> <b64_2> ...` lines).
    pub(crate) fn from_bpe_ranks(bpe_ranks: &str) -> Result<Self, String> {
        let mut map = HashMap::new();
        let mut max_token_bytes = 0usize;
        for line in bpe_ranks.lines() {
            if line.is_empty() {
                continue;
            }
            let mut parts = line.split(' ');
            let _marker = parts.next();
            let Some(offset_str) = parts.next() else {
                continue;
            };
            let base_rank: f64 = offset_str
                .parse()
                .map_err(|_| format!("invalid rank offset: {offset_str}"))?;
            if !base_rank.is_finite() {
                return Err("non-finite rank in bpe_ranks".to_owned());
            }
            let mut step = 0.0_f64;
            for token_b64 in parts {
                let bytes = base64::engine::general_purpose::STANDARD
                    .decode(token_b64)
                    .map_err(|_| "invalid base64 token in bpe_ranks".to_owned())?;
                let rank = base_rank + step;
                if !rank.is_finite() {
                    return Err("non-finite derived rank in bpe_ranks".to_owned());
                }
                max_token_bytes = max_token_bytes.max(bytes.len());
                map.insert(bytes, rank);
                step += 1.0;
            }
        }
        Ok(Self {
            ranks: map,
            max_token_bytes,
        })
    }

    /// Builds a table from pre-decoded flat token bytes, byte lengths, and finite ranks.
    pub(crate) fn from_flat(
        flat_bytes: &[u8],
        lengths: &[u32],
        ranks: &[f64],
    ) -> Result<Self, &'static str> {
        if lengths.len() != ranks.len() {
            return Err("lengths and ranks length mismatch");
        }
        let mut map = HashMap::with_capacity(ranks.len());
        let mut max_token_bytes = 0usize;
        let mut offset = 0usize;
        for (idx, &len_u32) in lengths.iter().enumerate() {
            let len = usize::try_from(len_u32).map_err(|_| "token length overflow")?;
            let end = offset.checked_add(len).ok_or("token offset overflow")?;
            if end > flat_bytes.len() {
                return Err("token flat bytes truncated");
            }
            let rank = ranks[idx];
            if !rank.is_finite() {
                return Err("non-finite rank");
            }
            max_token_bytes = max_token_bytes.max(len);
            map.insert(flat_bytes[offset..end].to_vec(), rank);
            offset = end;
        }
        Ok(Self {
            ranks: map,
            max_token_bytes,
        })
    }

    #[inline]
    fn lookup(&self, bytes: &[u8]) -> Option<f64> {
        if bytes.len() > self.max_token_bytes {
            return None;
        }
        self.ranks.get(bytes).copied()
    }

    #[inline]
    fn push_edge(&self, bytes: &[u8], parts: &[Part], heap: &mut BinaryHeap<Edge>, left: usize) {
        let l = parts[left];
        if l.next == NONE_IDX {
            return;
        }
        let r = parts[l.next];
        if let Some(rank) = self.lookup(&bytes[l.start..r.end]) {
            heap.push(Edge {
                left,
                right: l.next,
                left_epoch: l.epoch,
                right_epoch: r.epoch,
                rank,
                left_start: l.start,
            });
        }
    }

    /// Counts tokens in a single regex-matched piece, polling `cancel_flag` periodically.
    pub(crate) fn count_piece(
        &self,
        bytes: &[u8],
        cancel_flag: Option<&AtomicI32>,
    ) -> Result<u32, &'static str> {
        check_cancel(cancel_flag)?;
        if self.lookup(bytes).is_some() || bytes.len() == 1 {
            return Ok(1);
        }
        if bytes.is_empty() {
            return Ok(0);
        }
        let n = bytes.len();
        let mut parts: Vec<Part> = (0..n)
            .map(|i| Part {
                start: i,
                end: i + 1,
                prev: if i == 0 { NONE_IDX } else { i - 1 },
                next: if i + 1 == n { NONE_IDX } else { i + 1 },
                epoch: 0,
                alive: true,
            })
            .collect();
        let mut heap = BinaryHeap::with_capacity(n);
        for left in 0..(n - 1) {
            if left.trailing_zeros() >= 8 {
                check_cancel(cancel_flag)?;
            }
            self.push_edge(bytes, &parts, &mut heap, left);
        }
        let mut step = 0usize;
        while let Some(edge) = heap.pop() {
            if step.trailing_zeros() >= 8 {
                check_cancel(cancel_flag)?;
            }
            step = step.wrapping_add(1);
            let l = parts[edge.left];
            let r = parts[edge.right];
            if !l.alive
                || !r.alive
                || l.next != edge.right
                || l.epoch != edge.left_epoch
                || r.epoch != edge.right_epoch
            {
                continue;
            }
            parts[edge.left].end = r.end;
            parts[edge.left].epoch = l.epoch.wrapping_add(1);
            parts[edge.left].next = r.next;
            parts[edge.right].alive = false;
            parts[edge.right].epoch = r.epoch.wrapping_add(1);
            if r.next != NONE_IDX {
                parts[r.next].prev = edge.left;
            }
            let prev = parts[edge.left].prev;
            if prev != NONE_IDX {
                self.push_edge(bytes, &parts, &mut heap, prev);
            }
            self.push_edge(bytes, &parts, &mut heap, edge.left);
        }
        let mut count = 0u32;
        let mut cur = 0usize;
        while cur != NONE_IDX {
            let p = parts[cur];
            if self.lookup(&bytes[p.start..p.end]).is_some() {
                count += 1;
            }
            cur = p.next;
        }
        Ok(count)
    }
}

/// Full pattern + BPE ordinary counter when `fancy_regex` supports the pattern.
#[derive(Debug)]
pub(crate) struct OrdinaryCounter {
    pattern_str: String,
    regex: Option<Regex>,
    table: BpeTable,
}

impl OrdinaryCounter {
    pub(crate) fn new(pattern_str: String, table: BpeTable) -> Self {
        Self {
            pattern_str,
            regex: None,
            table,
        }
    }

    pub(crate) fn table(&self) -> &BpeTable {
        &self.table
    }

    /// Counts regex-matched pieces by their UTF-16 boundaries through a shared lease cache.
    pub(crate) fn count_pieces_cached(
        &self,
        text: &str,
        boundaries: &[u32],
        cache: &mut crate::piece_cache::NativePieceCache,
        lease: u32,
        cancel_flag: Option<&AtomicI32>,
    ) -> Result<u64, String> {
        if !boundaries.len().is_multiple_of(2) {
            return Err("piece boundaries must be pairs".to_owned());
        }
        let mut total = 0u64;
        let mut byte = 0usize;
        let mut utf16 = 0usize;
        for pair in boundaries.as_chunks::<2>().0 {
            check_cancel(cancel_flag).map_err(str::to_owned)?;
            let start_target =
                usize::try_from(pair[0]).map_err(|_| "piece boundary overflow".to_owned())?;
            let end_target =
                usize::try_from(pair[1]).map_err(|_| "piece boundary overflow".to_owned())?;
            let start = advance_utf16(text, &mut byte, &mut utf16, start_target, cancel_flag)?;
            let end = advance_utf16(text, &mut byte, &mut utf16, end_target, cancel_flag)?;
            let matched = text
                .get(start..end)
                .ok_or_else(|| "piece boundary is not on a character boundary".to_owned())?;
            let tokens = if let Some(hit) = cache.peek(lease, matched) {
                hit
            } else {
                let counted = self
                    .table
                    .count_piece(matched.as_bytes(), cancel_flag)
                    .map_err(str::to_owned)?;
                cache.record_miss(lease, matched, counted);
                counted
            };
            total += u64::from(tokens);
        }
        Ok(total)
    }

    pub(crate) fn count_text(
        &mut self,
        text: &str,
        cancel_flag: Option<&AtomicI32>,
    ) -> Result<u64, String> {
        check_cancel(cancel_flag).map_err(str::to_owned)?;
        if text.is_empty() {
            return Ok(0);
        }
        if self.regex.is_none() {
            let compiled = Regex::new(&self.pattern_str)
                .map_err(|e| format!("Invalid regular expression: {e}"))?;
            self.regex = Some(compiled);
        }
        let regex = self.regex.as_ref().expect("compiled above");
        let mut total = 0u64;
        let mut pos = 0usize;
        while pos <= text.len() {
            check_cancel(cancel_flag).map_err(str::to_owned)?;
            let Some(m) = regex
                .find_from_pos(text, pos)
                .map_err(|e| format!("regex match failed: {e}"))?
            else {
                break;
            };
            let matched = &text[m.start()..m.end()];
            let piece_tokens = self
                .table
                .count_piece(matched.as_bytes(), cancel_flag)
                .map_err(str::to_owned)?;
            total += u64::from(piece_tokens);
            if m.end() > m.start() {
                pos = m.end();
            } else {
                let Some(ch) = text[m.end()..].chars().next() else {
                    break;
                };
                pos = m.end() + ch.len_utf8();
            }
        }
        Ok(total)
    }
}

fn advance_utf16(
    text: &str,
    byte: &mut usize,
    utf16: &mut usize,
    target: usize,
    cancel_flag: Option<&AtomicI32>,
) -> Result<usize, String> {
    while *utf16 < target {
        let Some(ch) = text.get(*byte..).and_then(|rest| rest.chars().next()) else {
            return Err("piece boundary is past the text".to_owned());
        };
        *utf16 += ch.len_utf16();
        *byte += ch.len_utf8();
        if (*utf16).trailing_zeros() >= 8 {
            check_cancel(cancel_flag).map_err(str::to_owned)?;
        }
    }
    if *utf16 != target {
        return Err("piece boundary splits a surrogate pair".to_owned());
    }
    Ok(*byte)
}

#[inline]
fn check_cancel(cancel_flag: Option<&AtomicI32>) -> Result<(), &'static str> {
    if let Some(flag) = cancel_flag
        && flag.load(AtomicOrdering::Relaxed) != 0
    {
        return Err("tokenizer count cancelled");
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn table_of(pairs: &[(&[u8], f64)]) -> BpeTable {
        let mut flat = Vec::new();
        let mut lengths = Vec::new();
        let mut ranks = Vec::new();
        for &(bytes, rank) in pairs {
            flat.extend_from_slice(bytes);
            lengths.push(u32::try_from(bytes.len()).expect("small test token"));
            ranks.push(rank);
        }
        BpeTable::from_flat(&flat, &lengths, &ranks).expect("valid flat table")
    }

    #[test]
    fn merges_leftmost_equal_rank_pair_and_filters_missing_terminal_ranks() {
        let t = table_of(&[
            (b"a", 10.0),
            (b"b", 11.0),
            (b"c", 12.0),
            (b"d", 13.0),
            (b"ab", 1.0),
            (b"bc", 1.0),
            (b"cd", 2.0),
        ]);
        assert_eq!(
            t.count_piece(b"abcd", None),
            Ok(2),
            "ab and cd merge to 2 tokens"
        );

        let empty = table_of(&[]);
        assert_eq!(
            empty.count_piece(b"a", None),
            Ok(1),
            "js-tiktoken 1.0.21 bytePairEncode returns [undefined] (length 1) for single-byte piece"
        );
        assert_eq!(
            empty.count_piece(b"aa", None),
            Ok(0),
            "missing multi-byte tokens yield 0"
        );

        let partial = table_of(&[(b"ab", 1.0)]);
        assert_eq!(
            partial.count_piece(b"abc", None),
            Ok(1),
            "only ab is in vocabulary"
        );
    }

    #[test]
    fn respects_atomic_cancellation() {
        let t = table_of(&[(b"a", 0.0)]);
        let flag = AtomicI32::new(1);
        assert_eq!(
            t.count_piece(&vec![b'a'; 1024], Some(&flag)),
            Err("tokenizer count cancelled"),
            "cancelled flag stops count_piece"
        );
    }
}
