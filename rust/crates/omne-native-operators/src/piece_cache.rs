//! Bounded per-lease and global LRU piece cache mirroring the TypeScript `PieceCache`.

use foldhash::{HashMap, HashMapExt};

#[derive(Clone, Copy, Debug)]
pub(crate) struct CacheLimits {
    pub(crate) cache_bytes: usize,
    pub(crate) cache_entries: usize,
    pub(crate) lease_cache_bytes: usize,
    pub(crate) lease_cache_entries: usize,
    pub(crate) piece_bytes: usize,
}

#[derive(Clone, Copy, Debug, Default)]
pub(crate) struct CacheStats {
    pub(crate) cache_bytes: u32,
    pub(crate) cache_entries: u32,
    pub(crate) piece_hits: u32,
    pub(crate) piece_misses: u32,
}

#[derive(Debug, Default)]
struct Slot {
    lease: u32,
    piece: String,
    tokens: u32,
    bytes: usize,
    global_prev: Option<usize>,
    global_next: Option<usize>,
    lease_prev: Option<usize>,
    lease_next: Option<usize>,
}

#[derive(Debug)]
struct LeaseState {
    entries: HashMap<String, usize>,
    head: Option<usize>,
    tail: Option<usize>,
    bytes: usize,
}

impl LeaseState {
    fn new() -> Self {
        Self {
            entries: HashMap::new(),
            head: None,
            tail: None,
            bytes: 0,
        }
    }
}

/// Four-cursor doubly linked lists over one slot arena; no unsafe code.
#[derive(Debug)]
pub(crate) struct NativePieceCache {
    limits: CacheLimits,
    slots: Vec<Slot>,
    free: Vec<usize>,
    leases: HashMap<u32, LeaseState>,
    global_head: Option<usize>,
    global_tail: Option<usize>,
    global_bytes: usize,
    global_count: usize,
    hits: u32,
    misses: u32,
}

impl NativePieceCache {
    pub(crate) fn new(limits: CacheLimits) -> Self {
        Self {
            limits,
            slots: Vec::new(),
            free: Vec::new(),
            leases: HashMap::new(),
            global_head: None,
            global_tail: None,
            global_bytes: 0,
            global_count: 0,
            hits: 0,
            misses: 0,
        }
    }

    pub(crate) fn peek(&mut self, lease: u32, piece: &str) -> Option<u32> {
        let index = *self.leases.get(&lease)?.entries.get(piece)?;
        let tokens = self.slots[index].tokens;
        self.hits = self.hits.saturating_add(1);
        self.move_global_tail(index);
        self.move_lease_tail(lease, index);
        Some(tokens)
    }

    pub(crate) fn record_miss(&mut self, lease: u32, piece: &str, tokens: u32) {
        self.misses = self.misses.saturating_add(1);
        let bytes = utf16_bytes(piece);
        if !self.can_store(bytes) {
            return;
        }
        self.leases.entry(lease).or_insert_with(LeaseState::new);
        self.evict_lease(lease, bytes);
        self.evict_global(bytes);
        let index = self.alloc_slot(Slot {
            lease,
            piece: piece.to_owned(),
            tokens,
            bytes,
            ..Slot::default()
        });
        self.append_global_tail(index);
        self.global_bytes = self.global_bytes.saturating_add(bytes);
        self.global_count = self.global_count.saturating_add(1);
        self.append_lease_tail(lease, index, piece, bytes);
    }

    pub(crate) fn clear_lease(&mut self, lease: u32) {
        while let Some(head) = self.leases.get(&lease).and_then(|state| state.head) {
            self.remove_slot(head);
        }
        self.leases.remove(&lease);
    }

    pub(crate) fn reset(&mut self) {
        self.slots.clear();
        self.free.clear();
        self.leases.clear();
        self.global_head = None;
        self.global_tail = None;
        self.global_bytes = 0;
        self.global_count = 0;
        self.hits = 0;
        self.misses = 0;
    }

    pub(crate) fn stats(&self) -> CacheStats {
        CacheStats {
            cache_bytes: usize_to_u32(self.global_bytes),
            cache_entries: usize_to_u32(self.global_count),
            piece_hits: self.hits,
            piece_misses: self.misses,
        }
    }

    fn can_store(&self, bytes: usize) -> bool {
        let limit = self
            .limits
            .piece_bytes
            .min(self.limits.lease_cache_bytes)
            .min(self.limits.cache_bytes);
        bytes <= limit && self.limits.cache_entries > 0 && self.limits.lease_cache_entries > 0
    }

    fn evict_lease(&mut self, lease: u32, bytes: usize) {
        while let Some(state) = self.leases.get(&lease) {
            let full = state.bytes.saturating_add(bytes) > self.limits.lease_cache_bytes
                || state.entries.len() >= self.limits.lease_cache_entries;
            if !full {
                break;
            }
            let Some(oldest) = state.head else {
                break;
            };
            self.remove_slot(oldest);
        }
    }

    fn evict_global(&mut self, bytes: usize) {
        loop {
            let full = self.global_bytes.saturating_add(bytes) > self.limits.cache_bytes
                || self.global_count >= self.limits.cache_entries;
            if !full {
                break;
            }
            let Some(oldest) = self.global_head else {
                break;
            };
            self.remove_slot(oldest);
        }
    }

    fn alloc_slot(&mut self, slot: Slot) -> usize {
        if let Some(index) = self.free.pop() {
            self.slots[index] = slot;
            index
        } else {
            self.slots.push(slot);
            self.slots.len().saturating_sub(1)
        }
    }

    fn move_global_tail(&mut self, index: usize) {
        self.detach_global(index);
        self.append_global_tail(index);
    }

    fn detach_global(&mut self, index: usize) {
        let prev = self.slots[index].global_prev;
        let next = self.slots[index].global_next;
        if let Some(p) = prev {
            self.slots[p].global_next = next;
        } else {
            self.global_head = next;
        }
        if let Some(n) = next {
            self.slots[n].global_prev = prev;
        } else {
            self.global_tail = prev;
        }
    }

    fn append_global_tail(&mut self, index: usize) {
        let tail = self.global_tail;
        self.slots[index].global_prev = tail;
        self.slots[index].global_next = None;
        if let Some(t) = tail {
            self.slots[t].global_next = Some(index);
        } else {
            self.global_head = Some(index);
        }
        self.global_tail = Some(index);
    }

    fn move_lease_tail(&mut self, lease: u32, index: usize) {
        let prev = self.slots[index].lease_prev;
        let next = self.slots[index].lease_next;
        if let Some(state) = self.leases.get_mut(&lease) {
            if let Some(p) = prev {
                self.slots[p].lease_next = next;
            } else {
                state.head = next;
            }
            if let Some(n) = next {
                self.slots[n].lease_prev = prev;
            } else {
                state.tail = prev;
            }
            let tail = state.tail;
            self.slots[index].lease_prev = tail;
            self.slots[index].lease_next = None;
            if let Some(t) = tail {
                self.slots[t].lease_next = Some(index);
            } else {
                state.head = Some(index);
            }
            state.tail = Some(index);
        }
    }

    fn append_lease_tail(&mut self, lease: u32, index: usize, piece: &str, bytes: usize) {
        if let Some(state) = self.leases.get_mut(&lease) {
            state.entries.insert(piece.to_owned(), index);
            state.bytes = state.bytes.saturating_add(bytes);
            let tail = state.tail;
            self.slots[index].lease_prev = tail;
            self.slots[index].lease_next = None;
            if let Some(t) = tail {
                self.slots[t].lease_next = Some(index);
            } else {
                state.head = Some(index);
            }
            state.tail = Some(index);
        }
    }

    fn remove_slot(&mut self, index: usize) {
        let prev = self.slots[index].global_prev;
        let next = self.slots[index].global_next;
        if let Some(p) = prev {
            self.slots[p].global_next = next;
        } else {
            self.global_head = next;
        }
        if let Some(n) = next {
            self.slots[n].global_prev = prev;
        } else {
            self.global_tail = prev;
        }
        let lease = self.slots[index].lease;
        let bytes = self.slots[index].bytes;
        let piece = self.slots[index].piece.clone();
        let lease_prev = self.slots[index].lease_prev;
        let lease_next = self.slots[index].lease_next;
        if let Some(state) = self.leases.get_mut(&lease) {
            state.entries.remove(&piece);
            state.bytes = state.bytes.saturating_sub(bytes);
            if let Some(p) = lease_prev {
                self.slots[p].lease_next = lease_next;
            } else {
                state.head = lease_next;
            }
            if let Some(n) = lease_next {
                self.slots[n].lease_prev = lease_prev;
            } else {
                state.tail = lease_prev;
            }
        }
        self.global_bytes = self.global_bytes.saturating_sub(bytes);
        self.global_count = self.global_count.saturating_sub(1);
        self.slots[index] = Slot::default();
        self.free.push(index);
    }
}

fn utf16_bytes(piece: &str) -> usize {
    piece
        .encode_utf16()
        .count()
        .saturating_mul(2)
        .saturating_add(256)
}

fn usize_to_u32(value: usize) -> u32 {
    u32::try_from(value).unwrap_or(u32::MAX)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn limits(
        bytes: usize,
        entries: usize,
        lease_bytes: usize,
        lease_entries: usize,
    ) -> CacheLimits {
        CacheLimits {
            cache_bytes: bytes,
            cache_entries: entries,
            lease_cache_bytes: lease_bytes,
            lease_cache_entries: lease_entries,
            piece_bytes: 4096,
        }
    }

    #[test]
    fn prices_utf16_code_units_and_evicts_lease_then_global_lru() {
        let mut cache = NativePieceCache::new(limits(1200, 4, 520, 4));
        cache.record_miss(1, "a", 1);
        cache.record_miss(1, "b", 2);
        assert_eq!(cache.peek(1, "a"), Some(1), "a stays in the lease");
        cache.record_miss(2, "😀", 3);
        assert_eq!(cache.peek(2, "😀"), Some(3), "emoji is cached");
        let stats = cache.stats();
        assert_eq!(stats.cache_entries, 3, "three entries fit");
        assert_eq!(stats.piece_hits, 2, "respects LRU hit count");
        assert_eq!(stats.piece_misses, 3, "every miss counted");
        cache.clear_lease(1);
        assert_eq!(cache.peek(1, "a"), None, "lease one is cleared");
        let after_clear = cache.stats();
        assert_eq!(after_clear.piece_hits, stats.piece_hits, "clear keeps hits");
        assert_eq!(
            after_clear.piece_misses, stats.piece_misses,
            "clear keeps misses"
        );
        assert_eq!(cache.peek(2, "😀"), Some(3), "lease two survives");
    }

    #[test]
    fn evicts_oldest_global_entry_and_respects_narrow_caps() {
        let mut cache = NativePieceCache::new(limits(900, 2, 600, 2));
        cache.record_miss(1, "a", 1);
        cache.record_miss(2, "b", 2);
        cache.record_miss(3, "c", 3);
        assert_eq!(cache.peek(1, "a"), None, "global cap evicts the oldest");
        assert_eq!(cache.peek(2, "b"), Some(2), "newer entry stays");
        assert_eq!(cache.peek(3, "c"), Some(3), "newest entry stays");
        let large = "z".repeat(200);
        cache.record_miss(1, &large, 9);
        assert_eq!(
            cache.peek(1, &large),
            None,
            "over the lease cap is not stored"
        );
    }
}
