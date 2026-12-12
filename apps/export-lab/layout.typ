#let input = json("document.json")
#let options = input.options
#let colors = input.at("colors", default: (:))
#let palette = (
  ink: rgb(colors.at("ink", default: "#202b29")),
  heading: rgb(colors.at("heading", default: "#1e4a45")),
  link: rgb(colors.at("link", default: "#1e6661")),
  header: rgb(colors.at("header", default: "#e5eeea")),
  line: rgb(colors.at("line", default: "#c3d2cb")),
  code: rgb(colors.at("code", default: "#edf2ef")),
  stripe: rgb(colors.at("stripe", default: "#f6f8f7")),
  quote: rgb(colors.at("quote", default: "#f3f6f5")),
  accent: rgb(colors.at("accent", default: "#7a9d92")),
  muted: rgb(colors.at("muted", default: "#617772")),
)
#let continuous = sys.inputs.at("flow", default: "paged") == "continuous"
#let columns-count = if continuous { 1 } else { options.columns }
#let use-regions = columns-count > 1 and input.nodes.any(node => node.line in options.spanBefore)
#let page-width = if continuous { options.longWidth * 72pt / options.ppi } else { options.width * 1mm }
#let page-height = if continuous { auto } else { options.height * 1mm }
#let inner-width = page-width - (options.margins.left + options.margins.right) * 1mm
#let inner-height = if continuous { 240mm } else {
  page-height - (options.margins.top + options.margins.bottom) * 1mm
}
#let column-width = (inner-width - (columns-count - 1) * options.gutter * 1mm) / columns-count

#set page(
  width: page-width, height: page-height, columns: if use-regions { 1 } else { columns-count }, fill: white,
  margin: (top: options.margins.top * 1mm, right: options.margins.right * 1mm,
    bottom: options.margins.bottom * 1mm, left: options.margins.left * 1mm),
  numbering: if continuous { none } else { "1" },
)
#set columns(gutter: options.gutter * 1mm)
#set text(
  font: options.font, size: options.fontSize * 1pt,
  fill: palette.ink, lang: "en", region: "US",
)
#set par(leading: options.lineSpacing * 1em, spacing: .9em)
#show heading.where(level: 1): set text(size: 1.72em * options.headingScale, fill: palette.heading)
#show heading.where(level: 2): set text(size: 1.35em * options.headingScale, fill: palette.heading)
#show heading: set block(above: 1.1em, below: .5em, sticky: true)

#let children(node) = node.at("children", default: ())
#let asset(node) = input.assets.at(node.at("asset", default: ""), default: none)
#let picture(info, width-limit, height-limit, scale: 1, alt: none) = {
  let ratio = calc.min(scale, width-limit / (info.width * .75pt), height-limit / (info.height * .75pt))
  image(info.name, width: info.width * .75pt * ratio, alt: alt)
}
#let inline(nodes) = nodes.map(node => {
  let body = children(node)
  let literal = node.at("text", default: "")
  if node.kind == "text" or node.kind == "escaped-text" { text(literal) }
  else if node.kind == "soft-break" { [ ] }
  else if node.kind == "hard-break" or node.kind == "inline-break" { linebreak() }
  else if node.kind == "strong" { strong(inline(body)) }
  else if node.kind == "emphasis" { emph(inline(body)) }
  else if node.kind == "strikethrough" { strike(inline(body)) }
  else if node.kind == "link" {
    // Web links can be emitted directly. Local Markdown paths remain visible link text.
    if node.url.starts-with("https://") or node.url.starts-with("http://") or node.url.starts-with("mailto:") {
      link(node.url, text(fill: palette.link, inline(body)))
    } else { inline(body) }
  }
  else if node.kind == "task-marker" {
    box(width: .85em, height: .85em, stroke: .65pt + palette.muted, inset: 0pt,
      align(center + horizon, if node.label == "☑" { text(size: .75em, "×") }))
  }
  else if node.kind == "inline-code" { raw(literal) }
  else if node.kind == "image" or node.kind == "inline-math" {
    let info = asset(node)
    if info == none {
      text(if node.kind == "image" { "[" + node.label + "]" } else { literal })
    } else if node.kind == "inline-math" {
      box(baseline: 22%, picture(info, column-width, options.fontSize * 3pt))
    } else {
      let width = node.at("width", default: info.width) * .75pt * options.imageScale
      box(picture(info, calc.min(width, column-width), inner-height))
    }
  }
  else { inline(body) }
}).join()

#let alignments = (left: left, right: right, center: center)
#let cell(node) = inline(children(node))
#let display-asset(media, info, width, caption: none) = {
  let specified = media.at("width", default: info.width) * .75pt
  let image-width = if media.kind == "image" { specified * options.imageScale } else { specified }
  let alt = if media.kind == "image" { media.label } else { none }
  let artwork = align(center, picture(info, calc.min(width, image-width), inner-height * .83, alt: alt))
  if caption == none { block(width: 100%, breakable: false, artwork) }
  else {
    let label = align(center, text(size: .88em, inline(children(caption))))
    context {
      let caption-height = measure(block(width: width, label)).height
      if caption-height > inner-height * .35 {
        block(width: 100%, breakable: false, artwork)
        label
      } else {
        block(width: 100%, breakable: false, {
          align(center, picture(info, calc.min(width, image-width), inner-height * .86 - caption-height, alt: alt))
          v(.4em)
          label
        })
      }
    }
  }
}
#let draw(node, width: column-width) = {
  let body = children(node)
  if node.kind == "heading" { heading(level: node.level, inline(body)) }
  else if node.kind == "paragraph" { par(inline(body)) }
  else if node.kind == "figure" {
    let media = body.first()
    let caption = body.at(1, default: none)
    let info = asset(media)
    if info != none { display-asset(media, info, width, caption: caption) }
    else {
      if media.kind == "image" { inline((media,)) } else { draw(media, width: width) }
      if caption != none { par(inline(children(caption))) }
    }
  }
  else if node.kind == "table" and body.len() > 0 and node.align.len() > 0 {
    let rows = body.map(row => children(row).slice(0, calc.min(node.align.len(), children(row).len())))
    let row-cells(row) = range(node.align.len()).map(i => if i < row.len() { cell(row.at(i)) } else { [] })
    let has-header = body.first().header
    let widths = node.at("table", default: (:)).at("widths", default: ())
    table(
      columns: if widths.len() == node.align.len() { widths.map(w => w * 1fr) } else { node.align.map(_ => 1fr) },
      align: node.align.map(name => alignments.at(name, default: left)),
      fill: (_, y) => if y == 0 and has-header { palette.header } else if calc.odd(y) { palette.stripe },
      stroke: .35pt + palette.line,
      inset: (x: 4pt, y: 4pt),
      ..(if has-header {
        let headers = table.header(repeat: true, ..row-cells(rows.first()).map(cell => strong(cell)))
        (headers,) + rows.slice(1).map(row-cells).flatten()
      } else { rows.map(row-cells).flatten() }),
    )
  }
  else if node.kind == "block-quote" {
    block(
      inset: (left: 9pt, top: 4pt, bottom: 4pt, right: 6pt),
      stroke: (left: 1.5pt + palette.accent), fill: palette.quote,
      body.map(child => draw(child, width: width)).join(),
    )
  }
  else if node.kind == "list-item" {
    pad(left: calc.min(node.level, 8) * .9em, list(
      marker: text(node.label), body.map(child => draw(child, width: width)).join(),
    ))
  }
  else if node.kind == "fenced-code" or node.kind == "math-block" {
    let info = asset(node)
    if info != none {
      display-asset(node, info, width)
    } else {
      // A breakable block of individual lines keeps full source visible across pages.
      block(
        width: 100%, fill: palette.code, inset: 7pt,
        stroke: .35pt + palette.line, radius: 3pt,
        node.text.split("\n").enumerate().map(((index, line)) => {
          par(text(font: ("New Computer Modern Mono", ..options.font), size: .88em,
            [#text(fill: palette.muted)[#{index + 1}] #h(.5em)#text(line)]))
        }).join(),
      )
    }
  }
  else if node.kind == "thematic-break" { line(length: 100%, stroke: .5pt + rgb(colors.at("line", default: "#a0b5ad"))) }
  else if node.kind == "blank-line" { none }
  else { inline(body) }
}
#{
  let region = []
  for node in input.nodes {
    let force-page = not continuous and node.line in options.pageBreakBefore
    let span = use-regions and node.line in options.spanBefore
    if use-regions and (force-page or span) and region != [] {
      columns(columns-count, gutter: options.gutter * 1mm, region)
      region = []
    }
    if force-page { pagebreak(weak: true) }
    if span { draw(node, width: inner-width) }
    else if use-regions {
      if not force-page and node.line in options.columnBreakBefore { region += colbreak(weak: true) }
      region += draw(node)
    } else {
      if not force-page and columns-count > 1 and node.line in options.columnBreakBefore { colbreak(weak: true) }
      draw(node)
    }
  }
  if region != [] { columns(columns-count, gutter: options.gutter * 1mm, region) }
}
