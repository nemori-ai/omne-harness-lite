//! RFC 8785 canonical JSON writing and SHA-256 digest over pre-validated JSON text.

use sha2::{Digest, Sha256};
use std::cmp::Ordering;

#[derive(Clone, Copy, Debug)]
enum AstNode {
    Raw { start: usize, end: usize },
    Array { first: usize, count: usize },
    Object { first: usize, count: usize },
}

#[derive(Clone, Copy, Debug)]
struct ObjMember {
    key_start: usize,
    key_end: usize,
    key_esc: bool,
    val_node: usize,
}

#[derive(Debug)]
struct Arena {
    nodes: Vec<AstNode>,
    items: Vec<usize>,
    members: Vec<ObjMember>,
}

/// Canonicalizes a strict JSON text according to RFC 8785 (UTF-16 member key ordering).
pub(crate) fn canonicalize_json_bytes(b: &[u8]) -> Result<Vec<u8>, &'static str> {
    let mut pos = 0usize;
    skip_ws(b, &mut pos);
    let est = (b.len() / 16).max(16);
    let mut arena = Arena {
        nodes: Vec::with_capacity(est),
        items: Vec::with_capacity(est),
        members: Vec::with_capacity(est),
    };
    let root = parse_arena(b, &mut pos, &mut arena)?;
    skip_ws(b, &mut pos);
    if pos != b.len() {
        return Err("trailing bytes after JSON value");
    }
    let mut out = Vec::with_capacity(b.len());
    emit_arena(b, &arena, root, &mut out);
    Ok(out)
}

/// Computes `sha256:<hex>` of the RFC 8785 canonical JSON form of `b`.
pub(crate) fn canonical_digest_of_bytes(b: &[u8]) -> Result<String, &'static str> {
    let canonical = canonicalize_json_bytes(b)?;
    let digest = Sha256::digest(&canonical);
    let mut out = String::with_capacity(7 + 64);
    out.push_str("sha256:");
    push_hex(&digest, &mut out);
    Ok(out)
}

fn push_hex(bytes: &[u8], out: &mut String) {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    for &byte in bytes {
        out.push(char::from(HEX[usize::from(byte >> 4)]));
        out.push(char::from(HEX[usize::from(byte & 0x0f)]));
    }
}

#[inline]
fn skip_ws(b: &[u8], pos: &mut usize) {
    while *pos < b.len() && matches!(b[*pos], b' ' | b'\t' | b'\n' | b'\r') {
        *pos += 1;
    }
}

#[inline]
fn scan_string_span(b: &[u8], pos: &mut usize) -> Result<(usize, usize, bool), &'static str> {
    let start = *pos;
    if start >= b.len() || b[start] != b'"' {
        return Err("expected JSON string");
    }
    let slice = &b[start + 1..];
    let mut i = 0usize;
    let mut has_escape = false;
    while i < slice.len() {
        match slice[i] {
            b'"' => {
                let end = start + 1 + i + 1;
                *pos = end;
                return Ok((start, end, has_escape));
            }
            b'\\' => {
                if i + 1 >= slice.len() {
                    return Err("unterminated escape in JSON string");
                }
                has_escape = true;
                i += 2;
            }
            0x00..=0x1F => return Err("unescaped control character in JSON string"),
            _ => {
                i += 1;
            }
        }
    }
    Err("unterminated JSON string")
}

fn parse_arena(b: &[u8], pos: &mut usize, arena: &mut Arena) -> Result<usize, &'static str> {
    skip_ws(b, pos);
    if *pos >= b.len() {
        return Err("unexpected end of JSON input");
    }
    match b[*pos] {
        b'"' => {
            let (start, end, _) = scan_string_span(b, pos)?;
            let idx = arena.nodes.len();
            arena.nodes.push(AstNode::Raw { start, end });
            Ok(idx)
        }
        b'{' => parse_object(b, pos, arena),
        b'[' => parse_array(b, pos, arena),
        b't' if b[*pos..].starts_with(b"true") => {
            let start = *pos;
            *pos += 4;
            let idx = arena.nodes.len();
            arena.nodes.push(AstNode::Raw { start, end: *pos });
            Ok(idx)
        }
        b'f' if b[*pos..].starts_with(b"false") => {
            let start = *pos;
            *pos += 5;
            let idx = arena.nodes.len();
            arena.nodes.push(AstNode::Raw { start, end: *pos });
            Ok(idx)
        }
        b'n' if b[*pos..].starts_with(b"null") => {
            let start = *pos;
            *pos += 4;
            let idx = arena.nodes.len();
            arena.nodes.push(AstNode::Raw { start, end: *pos });
            Ok(idx)
        }
        c if c == b'-' || c.is_ascii_digit() => {
            let start = *pos;
            while *pos < b.len()
                && matches!(b[*pos], b'0'..=b'9' | b'-' | b'+' | b'.' | b'e' | b'E')
            {
                *pos += 1;
            }
            let lexeme = std::str::from_utf8(&b[start..*pos]).map_err(|_| "invalid UTF-8")?;
            let parsed: f64 = lexeme.parse().map_err(|_| "invalid JSON number")?;
            if !parsed.is_finite() {
                return Err("non-finite JSON number");
            }
            let idx = arena.nodes.len();
            arena.nodes.push(AstNode::Raw { start, end: *pos });
            Ok(idx)
        }
        _ => Err("unexpected token in JSON input"),
    }
}

fn parse_object(b: &[u8], pos: &mut usize, arena: &mut Arena) -> Result<usize, &'static str> {
    *pos += 1;
    skip_ws(b, pos);
    if *pos < b.len() && b[*pos] == b'}' {
        *pos += 1;
        let idx = arena.nodes.len();
        arena.nodes.push(AstNode::Object { first: 0, count: 0 });
        return Ok(idx);
    }
    let mut local: Vec<ObjMember> = Vec::with_capacity(8);
    let mut decoded_keys: Vec<Option<Vec<u16>>> = Vec::new();
    let mut any_escape = false;
    loop {
        skip_ws(b, pos);
        let (ks, ke, kesc) = scan_string_span(b, pos)?;
        if kesc {
            any_escape = true;
        }
        skip_ws(b, pos);
        if *pos >= b.len() || b[*pos] != b':' {
            return Err("expected colon after object key");
        }
        *pos += 1;
        let vnode = parse_arena(b, pos, arena)?;
        local.push(ObjMember {
            key_start: ks,
            key_end: ke,
            key_esc: kesc,
            val_node: vnode,
        });
        skip_ws(b, pos);
        if *pos >= b.len() {
            return Err("unterminated JSON object");
        }
        if b[*pos] == b',' {
            *pos += 1;
        } else if b[*pos] == b'}' {
            *pos += 1;
            break;
        } else {
            return Err("expected comma or closing brace in object");
        }
    }
    if any_escape {
        decoded_keys.reserve(local.len());
        for m in &local {
            let units = decode_json_key_utf16(&b[m.key_start + 1..m.key_end - 1], m.key_esc)?;
            decoded_keys.push(Some(units));
        }
        let mut order: Vec<usize> = (0..local.len()).collect();
        order.sort_by(|&ia, &ib| {
            let ka = decoded_keys[ia].as_deref().unwrap_or(&[]);
            let kb = decoded_keys[ib].as_deref().unwrap_or(&[]);
            ka.cmp(kb)
        });
        let sorted: Vec<ObjMember> = order.into_iter().map(|i| local[i]).collect();
        local = sorted;
    } else {
        for m in &local {
            if std::str::from_utf8(&b[m.key_start + 1..m.key_end - 1]).is_err() {
                return Err("invalid UTF-8 in object key");
            }
        }
        local.sort_by(|a, x| {
            cmp_unescaped_utf16(
                &b[a.key_start + 1..a.key_end - 1],
                &b[x.key_start + 1..x.key_end - 1],
            )
        });
    }
    let first = arena.members.len();
    let count = local.len();
    arena.members.extend_from_slice(&local);
    let idx = arena.nodes.len();
    arena.nodes.push(AstNode::Object { first, count });
    Ok(idx)
}

fn parse_array(b: &[u8], pos: &mut usize, arena: &mut Arena) -> Result<usize, &'static str> {
    *pos += 1;
    skip_ws(b, pos);
    if *pos < b.len() && b[*pos] == b']' {
        *pos += 1;
        let idx = arena.nodes.len();
        arena.nodes.push(AstNode::Array { first: 0, count: 0 });
        return Ok(idx);
    }
    let mut local: Vec<usize> = Vec::with_capacity(8);
    loop {
        let item = parse_arena(b, pos, arena)?;
        local.push(item);
        skip_ws(b, pos);
        if *pos >= b.len() {
            return Err("unterminated JSON array");
        }
        if b[*pos] == b',' {
            *pos += 1;
        } else if b[*pos] == b']' {
            *pos += 1;
            break;
        } else {
            return Err("expected comma or closing bracket in array");
        }
    }
    let first = arena.items.len();
    let count = local.len();
    arena.items.extend_from_slice(&local);
    let idx = arena.nodes.len();
    arena.nodes.push(AstNode::Array { first, count });
    Ok(idx)
}

fn emit_arena(b: &[u8], arena: &Arena, node_idx: usize, out: &mut Vec<u8>) {
    match arena.nodes[node_idx] {
        AstNode::Raw { start, end } => out.extend_from_slice(&b[start..end]),
        AstNode::Array { first, count } => {
            out.push(b'[');
            for i in 0..count {
                if i > 0 {
                    out.push(b',');
                }
                emit_arena(b, arena, arena.items[first + i], out);
            }
            out.push(b']');
        }
        AstNode::Object { first, count } => {
            out.push(b'{');
            for i in 0..count {
                if i > 0 {
                    out.push(b',');
                }
                let m = arena.members[first + i];
                out.extend_from_slice(&b[m.key_start..m.key_end]);
                out.push(b':');
                emit_arena(b, arena, m.val_node, out);
            }
            out.push(b'}');
        }
    }
}

fn cmp_unescaped_utf16(a: &[u8], b: &[u8]) -> Ordering {
    if a.is_ascii() && b.is_ascii() {
        return a.cmp(b);
    }
    let sa = std::str::from_utf8(a).unwrap_or("");
    let sb = std::str::from_utf8(b).unwrap_or("");
    sa.encode_utf16().cmp(sb.encode_utf16())
}

fn decode_json_key_utf16(inner: &[u8], has_escape: bool) -> Result<Vec<u16>, &'static str> {
    let s = std::str::from_utf8(inner).map_err(|_| "invalid UTF-8 in key")?;
    if !has_escape {
        return Ok(s.encode_utf16().collect());
    }
    let mut out: Vec<u16> = Vec::with_capacity(s.len());
    let bytes = s.as_bytes();
    let mut i = 0usize;
    while i < bytes.len() {
        if bytes[i] == b'\\' {
            i += 1;
            if i >= bytes.len() {
                return Err("unterminated key escape");
            }
            match bytes[i] {
                b'"' => out.push(u16::from(b'"')),
                b'\\' => out.push(u16::from(b'\\')),
                b'/' => out.push(u16::from(b'/')),
                b'b' => out.push(0x0008),
                b'f' => out.push(0x000C),
                b'n' => out.push(0x000A),
                b'r' => out.push(0x000D),
                b't' => out.push(0x0009),
                b'u' => {
                    if i + 4 >= bytes.len() {
                        return Err("truncated unicode escape");
                    }
                    let hex = &s[i + 1..i + 5];
                    let unit = u16::from_str_radix(hex, 16).map_err(|_| "invalid hex escape")?;
                    out.push(unit);
                    i += 4;
                }
                _ => return Err("unknown escape sequence"),
            }
            i += 1;
        } else {
            let ch = s[i..].chars().next().ok_or("unexpected end")?;
            let mut buf = [0u16; 2];
            out.extend_from_slice(ch.encode_utf16(&mut buf));
            i += ch.len_utf8();
        }
    }
    for idx in 0..out.len() {
        let u = out[idx];
        if (0xD800..=0xDBFF).contains(&u) {
            if idx + 1 >= out.len() || !(0xDC00..=0xDFFF).contains(&out[idx + 1]) {
                return Err("lone high surrogate in key");
            }
        } else if (0xDC00..=0xDFFF).contains(&u)
            && (idx == 0 || !(0xD800..=0xDBFF).contains(&out[idx - 1]))
        {
            return Err("lone low surrogate in key");
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sorts_keys_by_utf16_code_units_including_supplementary_planes() {
        // U+E000 (UTF-16: [0xE000]) vs U+1F600 (UTF-16: [0xD83D, 0xDE00]).
        // In UTF-8, U+E000 (EE 80 80) < U+1F600 (F0 9F 98 80).
        // In UTF-16 (RFC 8785), 0xD83D < 0xE000 so U+1F600 MUST come before U+E000!
        let input = "{\"\\ue000\":1,\"😀\":2}";
        let out = canonicalize_json_bytes(input.as_bytes()).expect("canonicalize succeeds");
        assert_eq!(
            String::from_utf8(out).expect("utf8"),
            "{\"😀\":2,\"\\ue000\":1}",
            "UTF-16 surrogate pair 0xD83D must sort before BMP 0xE000"
        );
    }

    #[test]
    fn computes_sha256_digest_of_canonical_form() {
        let a = canonical_digest_of_bytes(b"{\"b\":2,\"a\":[1,true,null]}").expect("digest a");
        let b = canonical_digest_of_bytes(b"{ \"a\" : [ 1 , true , null ] , \"b\" : 2 }")
            .expect("digest b");
        assert_eq!(
            a, b,
            "whitespace and key order do not change canonical digest"
        );
        assert!(a.starts_with("sha256:"), "digest has sha256: prefix");
        assert_eq!(a.len(), 71, "sha256: + 64 hex chars");
    }

    #[test]
    fn rejects_lone_surrogate_keys_and_invalid_json() {
        assert!(
            canonicalize_json_bytes(b"{\"\\ud800\":1}").is_err(),
            "lone surrogate key rejected"
        );
        assert!(
            canonicalize_json_bytes(b"{\"a\":1} extra").is_err(),
            "trailing bytes rejected"
        );
    }
}
