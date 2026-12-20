//! Native Rust operator for OMNE Browser `OutlineOperator` port.
//! Accelerates CPU-heavy AXTree outline prioritization, multi-token search, and structural diff
//! on massive real-world DOMs (2,000–20,000+ nodes) with zero external crate dependencies.
//!
//! ABI: flat binary / compact UTF-8 framing over C ABI (`malloc`-free caller buffer or owned result
//! freed via `omne_free_buf`) so Node can call it via lightweight FFI or WASM with minimal overhead.

use std::collections::{HashMap, HashSet};

#[derive(Clone, Debug)]
struct Node {
    id: i64,
    role: String,
    name: String,
    states: String, // comma-joined states
    value: String,
    secret: bool,
    parent: i64, // -1 for null
}

fn is_outline_role(role: &str) -> bool {
    matches!(
        role,
        "heading"
            | "button"
            | "link"
            | "textbox"
            | "searchbox"
            | "combobox"
            | "listbox"
            | "option"
            | "checkbox"
            | "radio"
            | "switch"
            | "tab"
            | "menuitem"
            | "slider"
            | "spinbutton"
            | "dialog"
            | "alert"
            | "status"
    )
}

fn is_primary_role(role: &str) -> bool {
    matches!(
        role,
        "dialog"
            | "textbox"
            | "searchbox"
            | "combobox"
            | "listbox"
            | "checkbox"
            | "radio"
            | "switch"
            | "slider"
            | "spinbutton"
            | "button"
            | "heading"
            | "tab"
            | "menuitem"
    )
}

fn is_chrome_landmark(role: &str) -> bool {
    matches!(role, "navigation" | "banner" | "contentinfo")
}

/// Parses tab-separated lines: id\trole\tname\tstates\tvalue\tsecret(0/1)\tparent(-1 or id)
fn parse_nodes(input: &str) -> Vec<Node> {
    let mut nodes = Vec::with_capacity(256);
    for line in input.split('\n') {
        if line.is_empty() {
            continue;
        }
        let mut parts = line.split('\t');
        let id = parts.next().and_then(|s| s.parse::<i64>().ok()).unwrap_or(0);
        let role = parts.next().unwrap_or("").to_string();
        let name = parts.next().unwrap_or("").to_string();
        let states = parts.next().unwrap_or("").to_string();
        let value = parts.next().unwrap_or("").to_string();
        let secret = parts.next().unwrap_or("0") == "1";
        let parent = parts.next().and_then(|s| s.parse::<i64>().ok()).unwrap_or(-1);
        nodes.push(Node { id, role, name, states, value, secret, parent });
    }
    nodes
}

fn clip_name(raw: &str, max_chars: usize) -> String {
    let mut collapsed = String::with_capacity(raw.len().min(max_chars * 4));
    let mut in_ws = true;
    for ch in raw.chars() {
        if ch.is_whitespace() {
            if !in_ws {
                collapsed.push(' ');
                in_ws = true;
            }
        } else {
            collapsed.push(ch);
            in_ws = false;
        }
    }
    if collapsed.ends_with(' ') {
        collapsed.pop();
    }
    let count = collapsed.chars().count();
    if count <= max_chars {
        collapsed
    } else {
        let mut out: String = collapsed.chars().take(max_chars - 1).collect();
        out.push('…');
        out
    }
}

fn json_item_bytes(ref_prefix: &str, id: i64, role: &str, name: &str, states: &str) -> usize {
    // Exact UTF-8 JSON size of {"ref":"...","role":"...","name":"...","states":[...]}
    let id_len = id.to_string().len();
    let states_len = if states.is_empty() {
        2
    } else {
        let mut s = 2;
        for (idx, st) in states.split(',').enumerate() {
            if idx > 0 {
                s += 1;
            }
            s += st.len() + 2;
        }
        s
    };
    let mut escaped_name = 0usize;
    for ch in name.chars() {
        match ch {
            '"' | '\\' => escaped_name += 2,
            c if (c as u32) < 0x20 => escaped_name += 6,
            c => escaped_name += c.len_utf8(),
        }
    }
    // {"ref":"","role":"","name":"","states":} => 40 bytes base (excluding quotes around array)
    40 + ref_prefix.len() + id_len + role.len() + escaped_name + states_len
}

fn is_under_chrome(
    idx: usize,
    nodes: &[Node],
    id_to_idx: &HashMap<i64, usize>,
    cache: &mut Vec<i8>,
) -> bool {
    if cache[idx] != -1 {
        return cache[idx] == 1;
    }
    let mut cur = nodes[idx].parent;
    let mut under = false;
    let mut hops = 0;
    while cur != -1 && hops < 64 {
        hops += 1;
        if let Some(&pidx) = id_to_idx.get(&cur) {
            let role = nodes[pidx].role.as_str();
            if is_chrome_landmark(role) {
                under = true;
                break;
            }
            if role == "main" || role == "dialog" {
                break;
            }
            cur = nodes[pidx].parent;
        } else {
            break;
        }
    }
    cache[idx] = if under { 1 } else { 0 };
    under
}

fn compute_outline(nodes: &[Node], ref_prefix: &str, budget: usize) -> String {
    let mut id_to_idx = HashMap::with_capacity(nodes.len());
    for (i, n) in nodes.iter().enumerate() {
        id_to_idx.insert(n.id, i);
    }
    let mut chrome_cache = vec![-1i8; nodes.len()];
    let mut primary = Vec::new();
    let mut chrome = Vec::new();
    let mut unnamed = Vec::new();
    for (i, n) in nodes.iter().enumerate() {
        if !is_outline_role(&n.role) {
            continue;
        }
        let named = !n.name.trim().is_empty();
        if !named && !matches!(n.role.as_str(), "textbox" | "searchbox" | "combobox") {
            unnamed.push(i);
        } else if n.role == "link" && is_under_chrome(i, nodes, &id_to_idx, &mut chrome_cache) {
            chrome.push(i);
        } else {
            primary.push(i);
        }
    }
    let total = primary.len() + chrome.len() + unnamed.len();
    let mut used = 1usize;
    let mut kept_ids = Vec::new();
    for idx in primary.into_iter().chain(chrome).chain(unnamed) {
        let n = &nodes[idx];
        let name = clip_name(&n.name, 80);
        let size = json_item_bytes(ref_prefix, n.id, &n.role, &name, &n.states) + 1;
        if used + size > budget {
            break;
        }
        kept_ids.push(n.id);
        used += size;
    }
    let more = total - kept_ids.len();
    let mut out = String::with_capacity(kept_ids.len() * 8 + 16);
    out.push_str(&more.to_string());
    for id in kept_ids {
        out.push(',');
        out.push_str(&id.to_string());
    }
    out
}

fn compute_matches(nodes: &[Node], query: &str, role_filter: &str, ref_prefix: &str, budget: usize) -> String {
    let norm_q: String = query.split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase();
    let tokens: Vec<&str> = norm_q.split(' ').filter(|s| !s.is_empty()).collect();
    let mut exact = Vec::new();
    let mut multi = Vec::new();
    for (i, n) in nodes.iter().enumerate() {
        if n.role == "none" || (!role_filter.is_empty() && n.role != role_filter) {
            continue;
        }
        let mut hay = String::with_capacity(n.name.len() + n.value.len() + 2);
        for w in n.name.split_whitespace() {
            if !hay.is_empty() { hay.push(' '); }
            hay.push_str(&w.to_lowercase());
        }
        if !n.secret && !n.value.is_empty() {
            for w in n.value.split_whitespace() {
                if !hay.is_empty() { hay.push(' '); }
                hay.push_str(&w.to_lowercase());
            }
        }
        if hay.contains(&norm_q) {
            exact.push(i);
        } else if tokens.len() > 1 && tokens.iter().all(|t| hay.contains(t)) {
            multi.push(i);
        }
    }
    let total = exact.len() + multi.len();
    let mut used = 1usize;
    let mut kept_ids = Vec::new();
    for idx in exact.into_iter().chain(multi) {
        let n = &nodes[idx];
        let name = clip_name(&n.name, 80);
        let size = json_item_bytes(ref_prefix, n.id, &n.role, &name, &n.states) + 1;
        if used + size > budget {
            break;
        }
        kept_ids.push(n.id);
        used += size;
    }
    let more = total - kept_ids.len();
    let mut out = String::with_capacity(kept_ids.len() * 8 + 16);
    out.push_str(&more.to_string());
    for id in kept_ids {
        out.push(',');
        out.push_str(&id.to_string());
    }
    out
}

fn compute_changes(before: &[Node], after: &[Node], ref_prefix: &str, budget: usize) -> String {
    let mut had: HashSet<(&str, &str)> = HashSet::with_capacity(before.len());
    for n in before {
        if is_outline_role(&n.role) {
            had.insert((n.role.as_str(), n.name.as_str()));
        }
    }
    let mut has: HashSet<(&str, &str)> = HashSet::with_capacity(after.len());
    let mut appeared_idx = Vec::new();
    for (i, n) in after.iter().enumerate() {
        if !is_outline_role(&n.role) {
            continue;
        }
        let key = (n.role.as_str(), n.name.as_str());
        has.insert(key);
        if !had.contains(&key) {
            appeared_idx.push(i);
        }
    }
    let gone = had.iter().filter(|k| !has.contains(*k)).count();
    let mut used = 1usize;
    let mut kept_ids = Vec::new();
    for idx in appeared_idx {
        let n = &after[idx];
        let name = clip_name(&n.name, 80);
        let size = json_item_bytes(ref_prefix, n.id, &n.role, &name, &n.states) + 1;
        if used + size > budget {
            break;
        }
        kept_ids.push(n.id);
        used += size;
    }
    let mut out = String::with_capacity(kept_ids.len() * 8 + 16);
    out.push_str(&gone.to_string());
    for id in kept_ids {
        out.push(',');
        out.push_str(&id.to_string());
    }
    out
}

// WASM memory exports for direct zero-dependency Node WebAssembly.instantiate
#[no_mangle]
pub extern "C" fn alloc(len: usize) -> *mut u8 {
    let mut buf = Vec::<u8>::with_capacity(len);
    let ptr = buf.as_mut_ptr();
    std::mem::forget(buf);
    ptr
}

#[no_mangle]
pub extern "C" fn dealloc(ptr: *mut u8, len: usize) {
    unsafe {
        let _ = Vec::from_raw_parts(ptr, 0, len);
    }
}

static mut LAST_RESULT: Vec<u8> = Vec::new();

#[no_mangle]
pub extern "C" fn result_ptr() -> *const u8 {
    unsafe { LAST_RESULT.as_ptr() }
}

#[no_mangle]
pub extern "C" fn result_len() -> usize {
    unsafe { LAST_RESULT.len() }
}

#[no_mangle]
pub extern "C" fn op_outline(ptr: *const u8, len: usize, pfx_ptr: *const u8, pfx_len: usize, budget: usize) -> usize {
    let input = unsafe { std::str::from_utf8_unchecked(std::slice::from_raw_parts(ptr, len)) };
    let pfx = unsafe { std::str::from_utf8_unchecked(std::slice::from_raw_parts(pfx_ptr, pfx_len)) };
    let nodes = parse_nodes(input);
    let res = compute_outline(&nodes, pfx, budget);
    unsafe {
        LAST_RESULT = res.into_bytes();
        LAST_RESULT.len()
    }
}

#[no_mangle]
pub extern "C" fn op_matches(
    ptr: *const u8, len: usize,
    q_ptr: *const u8, q_len: usize,
    r_ptr: *const u8, r_len: usize,
    pfx_ptr: *const u8, pfx_len: usize,
    budget: usize,
) -> usize {
    let input = unsafe { std::str::from_utf8_unchecked(std::slice::from_raw_parts(ptr, len)) };
    let q = unsafe { std::str::from_utf8_unchecked(std::slice::from_raw_parts(q_ptr, q_len)) };
    let r = unsafe { std::str::from_utf8_unchecked(std::slice::from_raw_parts(r_ptr, r_len)) };
    let pfx = unsafe { std::str::from_utf8_unchecked(std::slice::from_raw_parts(pfx_ptr, pfx_len)) };
    let nodes = parse_nodes(input);
    let res = compute_matches(&nodes, q, r, pfx, budget);
    unsafe {
        LAST_RESULT = res.into_bytes();
        LAST_RESULT.len()
    }
}

#[no_mangle]
pub extern "C" fn op_changes(
    b_ptr: *const u8, b_len: usize,
    a_ptr: *const u8, a_len: usize,
    pfx_ptr: *const u8, pfx_len: usize,
    budget: usize,
) -> usize {
    let b = unsafe { std::str::from_utf8_unchecked(std::slice::from_raw_parts(b_ptr, b_len)) };
    let a = unsafe { std::str::from_utf8_unchecked(std::slice::from_raw_parts(a_ptr, a_len)) };
    let pfx = unsafe { std::str::from_utf8_unchecked(std::slice::from_raw_parts(pfx_ptr, pfx_len)) };
    let bn = parse_nodes(b);
    let an = parse_nodes(a);
    let res = compute_changes(&bn, &an, pfx, budget);
    unsafe {
        LAST_RESULT = res.into_bytes();
        LAST_RESULT.len()
    }
}

/// Zero-copy single-pass scanner over raw CDP `{"nodes":[...]}` JSON bytes.
/// Extracts `{backendDOMNodeId, role.value, name.value, parentId}` without JS `JSON.parse`.
fn parse_cdp_json_nodes(raw: &[u8]) -> Vec<Node> {
    let mut nodes = Vec::with_capacity(512);
    let n = raw.len();
    let mut i = 0usize;
    let find_slice = |hay: &[u8], start: usize, needle: &[u8]| -> Option<usize> {
        hay[start..].windows(needle.len()).position(|w| w == needle).map(|p| start + p)
    };
    let read_str = |hay: &[u8], mut p: usize| -> (String, usize) {
        while p < hay.len() && (hay[p] == b' ' || hay[p] == b':' || hay[p] == b'\t') { p += 1; }
        if p >= hay.len() || hay[p] != b'"' { return (String::new(), p); }
        p += 1;
        let mut out = Vec::with_capacity(32);
        while p < hay.len() {
            let b = hay[p];
            if b == b'\\' && p + 1 < hay.len() {
                out.push(hay[p + 1]);
                p += 2;
                continue;
            }
            if b == b'"' {
                p += 1;
                break;
            }
            out.push(b);
            p += 1;
        }
        (String::from_utf8_lossy(&out).into_owned(), p)
    };
    let read_i64 = |hay: &[u8], mut p: usize| -> (i64, usize) {
        while p < hay.len() && (hay[p] == b' ' || hay[p] == b':' || hay[p] == b'"') { p += 1; }
        let mut sign = 1i64;
        if p < hay.len() && hay[p] == b'-' { sign = -1; p += 1; }
        let mut v = 0i64;
        while p < hay.len() && hay[p].is_ascii_digit() {
            v = v * 10 + (hay[p] - b'0') as i64;
            p += 1;
        }
        (v * sign, p)
    };

    while let Some(pos) = find_slice(raw, i, b"\"backendDOMNodeId\"") {
        let (id, after_id) = read_i64(raw, pos + 18);
        let obj_end = find_slice(raw, after_id, b"\"backendDOMNodeId\"").unwrap_or(n);
        let role = if let Some(rp) = find_slice(raw, after_id, b"\"role\"") {
            if rp < obj_end {
                if let Some(vp) = find_slice(raw, rp, b"\"value\"") {
                    if vp < obj_end { read_str(raw, vp + 7).0 } else { String::new() }
                } else { String::new() }
            } else { String::new() }
        } else { String::new() };
        let name = if let Some(np) = find_slice(raw, after_id, b"\"name\"") {
            if np < obj_end {
                if let Some(vp) = find_slice(raw, np, b"\"value\"") {
                    if vp < obj_end { read_str(raw, vp + 7).0 } else { String::new() }
                } else { String::new() }
            } else { String::new() }
        } else { String::new() };
        let parent = if let Some(pp) = find_slice(raw, after_id, b"\"parentId\"") {
            if pp < obj_end { read_i64(raw, pp + 10).0 } else { -1 }
        } else { -1 };
        nodes.push(Node { id, role, name, states: String::new(), value: String::new(), secret: false, parent });
        i = obj_end;
    }
    nodes
}

#[no_mangle]
pub extern "C" fn op_outline_cdp_json(
    ptr: *const u8, len: usize,
    pfx_ptr: *const u8, pfx_len: usize,
    budget: usize,
) -> usize {
    let raw = unsafe { std::slice::from_raw_parts(ptr, len) };
    let pfx = unsafe { std::str::from_utf8_unchecked(std::slice::from_raw_parts(pfx_ptr, pfx_len)) };
    let nodes = parse_cdp_json_nodes(raw);
    let res = compute_outline(&nodes, pfx, budget);
    unsafe {
        LAST_RESULT = res.into_bytes();
        LAST_RESULT.len()
    }
}
