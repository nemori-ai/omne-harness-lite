//! Pure Node-API computation operators for `omne-harness-lite`:
//! - RFC 8785 canonical JSON writing and SHA-256 digest
//! - `js-tiktoken` 1.0.21 compatible BPE piece & text token counting

mod bpe;
mod canonical;
mod piece_cache;

use bpe::{BpeTable, OrdinaryCounter};
use canonical::{canonical_digest_of_bytes, canonicalize_json_bytes};
use napi::bindgen_prelude::ClassInstance;
use napi::bindgen_prelude::Uint8Array;
use napi_derive::napi;
use piece_cache::{CacheLimits, CacheStats, NativePieceCache as PieceCacheCore};
use std::sync::atomic::AtomicI32;

/// Operator version marker checked by TypeScript ports on load.
#[napi]
pub fn operators_version() -> &'static str {
    "omne-native-operators/1"
}

/// Canonicalizes a pre-validated strict JSON text according to RFC 8785.
#[napi]
pub fn canonicalize_strict_json_text(text: String) -> napi::Result<String> {
    let bytes = canonicalize_json_bytes(text.as_bytes()).map_err(napi::Error::from_reason)?;
    String::from_utf8(bytes).map_err(|_| napi::Error::from_reason("invalid UTF-8 output"))
}

/// Computes `sha256:<hex>` of the RFC 8785 canonical JSON form of a pre-validated strict JSON text.
#[napi]
pub fn canonical_digest_strict_json_text(text: String) -> napi::Result<String> {
    canonical_digest_of_bytes(text.as_bytes()).map_err(napi::Error::from_reason)
}

/// Stats of a native piece cache, matching `PieceCache.snapshot()`.
#[napi(object)]
#[derive(Debug)]
pub struct NativeCacheStats {
    pub cache_bytes: u32,
    pub cache_entries: u32,
    pub piece_hits: u32,
    pub piece_misses: u32,
}

/// Shared bounded piece cache for a tokenizer worker.
#[napi]
#[derive(Debug)]
pub struct NativePieceCache {
    inner: PieceCacheCore,
}

#[napi]
impl NativePieceCache {
    #[napi(constructor)]
    pub fn new(
        cache_bytes: u32,
        cache_entries: u32,
        lease_cache_bytes: u32,
        lease_cache_entries: u32,
        piece_bytes: u32,
    ) -> napi::Result<Self> {
        let convert = |value: u32, name: &'static str| {
            usize::try_from(value)
                .map_err(|_| napi::Error::from_reason(format!("invalid {name} limit")))
        };
        let limits = CacheLimits {
            cache_bytes: convert(cache_bytes, "maxCacheBytes")?,
            cache_entries: convert(cache_entries, "maxCacheEntries")?,
            lease_cache_bytes: convert(lease_cache_bytes, "maxLeaseCacheBytes")?,
            lease_cache_entries: convert(lease_cache_entries, "maxLeaseCacheEntries")?,
            piece_bytes: convert(piece_bytes, "maxPieceBytes")?,
        };
        Ok(Self {
            inner: PieceCacheCore::new(limits),
        })
    }

    #[napi]
    pub fn peek(&mut self, lease: u32, piece: String) -> Option<u32> {
        self.inner.peek(lease, &piece)
    }

    #[napi]
    pub fn record_miss(&mut self, lease: u32, piece: String, tokens: u32) {
        self.inner.record_miss(lease, &piece, tokens);
    }

    #[napi]
    pub fn clear_lease(&mut self, lease: u32) {
        self.inner.clear_lease(lease);
    }

    #[napi]
    pub fn reset_cache(&mut self) {
        self.inner.reset();
    }

    #[napi]
    pub fn cache_stats(&self) -> NativeCacheStats {
        let stats: CacheStats = self.inner.stats();
        NativeCacheStats {
            cache_bytes: stats.cache_bytes,
            cache_entries: stats.cache_entries,
            piece_hits: stats.piece_hits,
            piece_misses: stats.piece_misses,
        }
    }
}

/// Pure BPE counter initialized once per pinned vocabulary snapshot.
#[napi]
#[derive(Debug)]
pub struct NativeTokenizerOperator {
    counter: OrdinaryCounter,
}

#[napi]
impl NativeTokenizerOperator {
    /// Constructs an operator from a regex pattern and flat decoded vocabulary bytes/lengths/ranks.
    #[napi(constructor)]
    pub fn new(
        pattern: String,
        flat_bytes: Uint8Array,
        lengths: Vec<u32>,
        ranks: Vec<f64>,
    ) -> napi::Result<Self> {
        let table =
            BpeTable::from_flat(&flat_bytes, &lengths, &ranks).map_err(napi::Error::from_reason)?;
        Ok(Self {
            counter: OrdinaryCounter::new(pattern, table),
        })
    }

    /// Constructs an operator directly from `pat_str` and raw `bpe_ranks` text.
    #[napi(factory)]
    pub fn from_bpe_ranks(pattern: String, bpe_ranks: String) -> napi::Result<Self> {
        let table = BpeTable::from_bpe_ranks(&bpe_ranks).map_err(napi::Error::from_reason)?;
        Ok(Self {
            counter: OrdinaryCounter::new(pattern, table),
        })
    }

    /// Counts tokens in a single regex-matched piece, observing an optional `Int32Array` cancellation cell.
    #[napi]
    pub fn count_piece(
        &self,
        piece: String,
        cancellation: Option<Uint8Array>,
    ) -> napi::Result<u32> {
        with_cancel_cell(cancellation.as_deref(), |cancel| {
            self.counter
                .table()
                .count_piece(piece.as_bytes(), cancel)
                .map_err(napi::Error::from_reason)
        })
    }

    /// Counts tokens in a batch of cache-miss pieces in a single N-API crossing.
    #[napi]
    pub fn count_pieces(
        &self,
        pieces: Vec<String>,
        cancellation: Option<Uint8Array>,
    ) -> napi::Result<Vec<u32>> {
        with_cancel_cell(cancellation.as_deref(), |cancel| {
            let mut out = Vec::with_capacity(pieces.len());
            for piece in &pieces {
                let count = self
                    .counter
                    .table()
                    .count_piece(piece.as_bytes(), cancel)
                    .map_err(napi::Error::from_reason)?;
                out.push(count);
            }
            Ok(out)
        })
    }

    /// Counts pieces whose UTF-16 boundaries were matched by the host regex, with a shared native cache.
    #[napi]
    pub fn count_offsets_cached(
        &self,
        mut cache: ClassInstance<'_, NativePieceCache>,
        lease: u32,
        text: String,
        boundaries: Vec<u32>,
        cancellation: Option<Uint8Array>,
    ) -> napi::Result<String> {
        with_cancel_cell(cancellation.as_deref(), |cancel| {
            let total = self
                .counter
                .count_pieces_cached(&text, &boundaries, &mut cache.inner, lease, cancel)
                .map_err(napi::Error::from_reason)?;
            Ok(total.to_string())
        })
    }

    /// Counts an entire ordinary text string directly in Rust (regex split + BPE).
    #[napi]
    pub fn count_ordinary_text(
        &mut self,
        text: String,
        cancellation: Option<Uint8Array>,
    ) -> napi::Result<String> {
        let total = with_cancel_cell(cancellation.as_deref(), |cancel| {
            self.counter
                .count_text(&text, cancel)
                .map_err(napi::Error::from_reason)
        })?;
        Ok(total.to_string())
    }
}

fn with_cancel_cell<T>(
    bytes: Option<&[u8]>,
    f: impl FnOnce(Option<&AtomicI32>) -> napi::Result<T>,
) -> napi::Result<T> {
    let Some(slice) = bytes else {
        return f(None);
    };
    if slice.len() < std::mem::size_of::<AtomicI32>() {
        return f(None);
    }
    let ptr = slice.as_ptr();
    if ptr.align_offset(std::mem::align_of::<AtomicI32>()) != 0 {
        if slice[..4] != [0, 0, 0, 0] {
            return Err(napi::Error::from_reason("tokenizer count cancelled"));
        }
        return f(None);
    }
    #[expect(
        clippy::cast_ptr_alignment,
        reason = "align_offset against AtomicI32 was verified equal to 0 above"
    )]
    let aligned_ptr = ptr.cast::<AtomicI32>();
    // SAFETY: `slice` has at least 4 bytes, `aligned_ptr` is verified 4-byte aligned, and `slice`
    // borrows the backing `ArrayBuffer`/`SharedArrayBuffer` alive for the synchronous duration of `f`.
    let cell = unsafe { &*aligned_ptr };
    f(Some(cell))
}
