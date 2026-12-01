use super::atom::{Atom, AtomKind};
use crate::syntax::tree::ImagePresentation;

#[derive(Clone, Debug)]
pub(super) struct HtmlImage {
    pub(super) destination: String,
    pub(super) alt: String,
    pub(super) title: Option<String>,
    pub(super) presentation: ImagePresentation,
}

/// Recognize a bounded, single-line subset of HTML without reparsing the
/// document as HTML. The atom owns exactly the original Markdown range.
pub(super) fn at(source: &str, start: usize, end: usize, table_cell: bool) -> Option<Atom> {
    const MAX_TAG_BYTES: usize = 16 * 1024;
    let bytes = source
        .as_bytes()
        .get(..end.min(start.saturating_add(MAX_TAG_BYTES)))?;
    let mut cursor = start + 1;
    let name_start = cursor;
    while bytes.get(cursor).is_some_and(u8::is_ascii_alphabetic) {
        cursor += 1;
    }
    let name = &source[name_start..cursor];
    let image = name.eq_ignore_ascii_case("img");
    if !image && !name.eq_ignore_ascii_case("br") {
        return None;
    }
    let mut destination = None;
    let mut alt = None;
    let mut title = None;
    let mut width = None;
    let mut height = None;
    let mut style = None;
    let mut classes = None;
    loop {
        let before_space = cursor;
        skip_space(bytes, &mut cursor);
        match bytes.get(cursor)? {
            b'>' => {
                cursor += 1;
                break;
            }
            b'/' if bytes.get(cursor + 1) == Some(&b'>') => {
                cursor += 2;
                break;
            }
            _ if image && before_space != cursor => {}
            _ => return None,
        }
        let attr_start = cursor;
        while bytes
            .get(cursor)
            .is_some_and(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b':'))
        {
            cursor += 1;
        }
        if attr_start == cursor {
            return None;
        }
        let attr = &source[attr_start..cursor];
        let attr_end = cursor;
        skip_space(bytes, &mut cursor);
        let value = if bytes.get(cursor) == Some(&b'=') {
            cursor += 1;
            skip_space(bytes, &mut cursor);
            attribute_value(source, bytes, &mut cursor)?
        } else {
            cursor = attr_end;
            ""
        };
        let target = [
            ("src", &mut destination),
            ("alt", &mut alt),
            ("title", &mut title),
            ("width", &mut width),
            ("height", &mut height),
            ("style", &mut style),
            ("class", &mut classes),
        ]
        .into_iter()
        .find_map(|(name, target)| attr.eq_ignore_ascii_case(name).then_some(target));
        if let Some(target) = target {
            target.get_or_insert(value);
        }
    }
    let kind = if image {
        let destination = decode_attribute(destination?, table_cell);
        if destination.trim().is_empty() {
            return None;
        }
        let mut presentation = ImagePresentation {
            width: width.and_then(|value| dimension(value, true, true)),
            height: height.and_then(|value| dimension(value, true, false)),
            ..Default::default()
        };
        if let Some(style) = style {
            apply_style(&decode_attribute(style, table_cell), &mut presentation);
        }
        if let Some(classes) = classes {
            presentation.classes = decode_attribute(classes, table_cell)
                .split_ascii_whitespace()
                .filter(|name| {
                    name.len() <= 64
                        && name
                            .bytes()
                            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
                })
                .take(16)
                .map(str::to_owned)
                .collect();
        }
        AtomKind::HtmlImage(Box::new(HtmlImage {
            destination,
            alt: alt.map_or_else(String::new, |value| decode_attribute(value, table_cell)),
            title: title.map(|value| decode_attribute(value, table_cell)),
            presentation,
        }))
    } else {
        AtomKind::HtmlBreak
    };
    Some(Atom {
        bytes: start..cursor,
        kind,
    })
}

fn skip_space(bytes: &[u8], cursor: &mut usize) {
    while bytes
        .get(*cursor)
        .is_some_and(|byte| matches!(byte, b' ' | b'\t'))
    {
        *cursor += 1;
    }
}

fn attribute_value<'a>(source: &'a str, bytes: &[u8], cursor: &mut usize) -> Option<&'a str> {
    if let quote @ (b'\'' | b'"') = *bytes.get(*cursor)? {
        *cursor += 1;
        let start = *cursor;
        loop {
            match *bytes.get(*cursor)? {
                end if end == quote => {
                    let value = &source[start..*cursor];
                    *cursor += 1;
                    return Some(value);
                }
                b'\n' | b'\r' | b'<' | 0 => return None,
                _ => *cursor += 1,
            }
        }
    }
    let start = *cursor;
    while let Some(&byte) = bytes.get(*cursor) {
        match byte {
            b' ' | b'\t' | b'>' => break,
            b'\n' | b'\r' | b'<' | b'"' | b'\'' | b'=' | b'`' | 0 => return None,
            _ => *cursor += 1,
        }
    }
    if *cursor == start {
        None
    } else {
        source.get(start..*cursor)
    }
}

fn dimension(input: &str, bare_pixels: bool, percentage: bool) -> Option<String> {
    let input = input.trim();
    let (value, unit, limit) = if let Some(value) = input.strip_suffix("px") {
        (value, "px", 8192.0)
    } else if percentage && let Some(value) = input.strip_suffix('%') {
        (value, "%", 100.0)
    } else if bare_pixels {
        (input, "px", 8192.0)
    } else {
        return None;
    };
    if !value
        .bytes()
        .all(|byte| byte.is_ascii_digit() || byte == b'.')
    {
        return None;
    }
    let value: f64 = value.parse().ok()?;
    (value > 0.0 && value <= limit).then(|| format!("{value}{unit}"))
}

fn apply_style(style: &str, presentation: &mut ImagePresentation) {
    // The accepted grammar is a list of scalar declarations. Reject contexts
    // in which a semicolon may occur inside a string, comment or function.
    if style.contains(['(', ')', '\'', '"', '\\', '!']) || style.contains("/*") {
        return;
    }
    for (name, value) in style.split(';').filter_map(|decl| decl.split_once(':')) {
        let name = name.trim();
        let value = value.trim().to_ascii_lowercase();
        if name.eq_ignore_ascii_case("height") && value == "auto" {
            presentation.height = None;
        } else if name.eq_ignore_ascii_case("height") {
            if let Some(value) = dimension(&value, false, false) {
                presentation.height = Some(value);
            }
        } else if name.eq_ignore_ascii_case("width")
            && let Some(value) = dimension(&value, false, true)
        {
            presentation.width = Some(value);
        } else if name.eq_ignore_ascii_case("max-width")
            && let Some(value) = dimension(&value, false, true)
        {
            presentation.max_width = Some(value);
        }
    }
}

fn decode_attribute(value: &str, table_cell: bool) -> String {
    let value = if table_cell {
        // A GFM escape protects the pipe before the inline parser sees it.
        std::borrow::Cow::Owned(value.replace("\\|", "|"))
    } else {
        std::borrow::Cow::Borrowed(value)
    };
    let mut decoded = String::with_capacity(value.len());
    let mut rest = value.as_ref();
    while let Some((prefix, suffix)) = rest.split_once('&') {
        decoded.push_str(prefix);
        let entity = suffix
            .as_bytes()
            .iter()
            .take(16)
            .position(|&byte| byte == b';');
        if let Some(end) = entity
            && let Some(character) = decode_entity(&suffix[..end])
        {
            decoded.push(character);
            rest = &suffix[end + 1..];
        } else {
            decoded.push('&');
            rest = suffix;
        }
    }
    decoded.push_str(rest);
    decoded
}

fn decode_entity(entity: &str) -> Option<char> {
    Some(match entity {
        "amp" => '&',
        "quot" => '"',
        "apos" => '\'',
        "lt" => '<',
        "gt" => '>',
        _ => {
            let digits = entity.strip_prefix('#')?;
            let value = if let Some(hex) = digits.strip_prefix(['x', 'X']) {
                u32::from_str_radix(hex, 16).ok()?
            } else {
                digits.parse().ok()?
            };
            char::from_u32(value).filter(|character| !character.is_control())?
        }
    })
}
