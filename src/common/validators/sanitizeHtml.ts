const ALLOWED_TAGS = new Set([
  "b",
  "strong",
  "i",
  "em",
  "u",
  "br",
  "p",
  "div",
  "span",
  "font",
]);

const DROP_WITH_CONTENT_TAGS = new Set([
  "script",
  "style",
  "iframe",
  "object",
  "embed",
  "svg",
  "math",
  "noscript",
]);

const SAFE_FONT_SIZE_RE = /^[1-7]$/;
const SAFE_STYLE_PROP_RE = /^(?:font-weight|font-size|font-style|text-decoration)\s*:\s*[^;()<>]+$/i;
const VALID_ENTITY_RE = /^&(?:#\d+|#x[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]+);/;

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  colon: ":",
  tab: "\t",
  newline: "\n",
};

const decodeHtmlEntities = (value: string): string =>
  value.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z][a-zA-Z0-9]+);?/g, (full, body: string) => {
    const lower = body.toLowerCase();
    if (lower.startsWith("#x")) {
      const code = Number.parseInt(lower.slice(2), 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : full;
    }
    if (lower.startsWith("#")) {
      const code = Number.parseInt(lower.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : full;
    }
    return NAMED_ENTITIES[lower] ?? full;
  });

const escapeHtmlText = (text: string): string => {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "<") {
      out += "&lt;";
    } else if (ch === ">") {
      out += "&gt;";
    } else if (ch === "&") {
      const rest = text.slice(i);
      const match = VALID_ENTITY_RE.exec(rest);
      if (match) {
        out += match[0];
        i += match[0].length - 1;
      } else {
        out += "&amp;";
      }
    } else {
      out += ch;
    }
  }
  return out;
};

const escapeAttrValue = (value: string): string =>
  escapeHtmlText(value).replace(/"/g, "&quot;");

const sanitizeStyleAttribute = (styleValue: string): string => {
  const decoded = decodeHtmlEntities(styleValue);
  const parts = decoded
    .split(";")
    .map((p) => p.trim())
    .filter(Boolean)
    .filter((decl) => {
      // eslint-disable-next-line no-control-regex
      const normalized = decl.replace(/[\u0000-\u0020]+/g, "").toLowerCase();
      if (
        normalized.includes("expression") ||
        normalized.includes("javascript:") ||
        normalized.includes("vbscript:") ||
        normalized.includes("data:") ||
        normalized.includes("url(")
      ) {
        return false;
      }
      return SAFE_STYLE_PROP_RE.test(decl);
    });

  return parts.join("; ");
};

const sanitizeDomNode = (node: Node, doc: Document): Node | null => {
  if (node.nodeType === 3) {
    return doc.createTextNode(node.textContent ?? "");
  }

  if (node.nodeType !== 1) {
    return null;
  }

  const el = node as Element;
  const tagName = el.tagName.toLowerCase();

  if (DROP_WITH_CONTENT_TAGS.has(tagName)) {
    return null;
  }

  if (!ALLOWED_TAGS.has(tagName)) {
    const fragment = doc.createDocumentFragment();
    Array.from(el.childNodes).forEach((child) => {
      const sanitizedChild = sanitizeDomNode(child, doc);
      if (sanitizedChild) fragment.appendChild(sanitizedChild);
    });
    return fragment;
  }

  const cleanEl = doc.createElement(tagName);

  if (tagName === "font") {
    const sizeAttr = el.getAttribute("size")?.trim();
    if (sizeAttr && SAFE_FONT_SIZE_RE.test(sizeAttr)) {
      cleanEl.setAttribute("size", sizeAttr);
    }
  }

  if (tagName === "span" || tagName === "p" || tagName === "div") {
    const styleAttr = el.getAttribute("style");
    if (styleAttr) {
      const safeStyle = sanitizeStyleAttribute(styleAttr);
      if (safeStyle) {
        cleanEl.setAttribute("style", safeStyle);
      }
    }
  }

  Array.from(el.childNodes).forEach((child) => {
    const sanitizedChild = sanitizeDomNode(child, doc);
    if (sanitizedChild) cleanEl.appendChild(sanitizedChild);
  });

  return cleanEl;
};

const VOID_ALLOWED_TAGS = new Set(["br"]);

interface ParsedTag {
  isClosing: boolean;
  isSelfClosing: boolean;
  tagName: string;
  attrs: Record<string, string>;
  endIndex: number;
}

const parseHtmlTagAt = (html: string, startIndex: number): ParsedTag | null => {
  const len = html.length;
  let i = startIndex + 1;
  if (i >= len) return null;

  let isClosing = false;
  if (html[i] === "/") {
    isClosing = true;
    i++;
  }

  const nameStart = i;
  while (i < len && /[a-zA-Z0-9:-]/.test(html[i])) {
    i++;
  }
  const tagName = html.slice(nameStart, i).toLowerCase();
  if (!tagName) return null;

  const attrs: Record<string, string> = {};
  let isSelfClosing = false;

  while (i < len) {
    const ch = html[i];
    if (ch === ">") {
      return { isClosing, isSelfClosing, tagName, attrs, endIndex: i };
    }
    if (ch === "<") {
      // Tag malformada com '<' interno: encerra antes do próximo '<'
      return {
        isClosing,
        isSelfClosing,
        tagName,
        attrs,
        endIndex: i - 1,
      };
    }
    if (ch === "/") {
      isSelfClosing = true;
      i++;
      continue;
    }
    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    isSelfClosing = false;
    const attrStart = i;
    while (i < len && !/[\s=/>"<']/.test(html[i])) {
      i++;
    }
    const attrName = html.slice(attrStart, i).toLowerCase();
    while (i < len && /\s/.test(html[i])) {
      i++;
    }

    let attrVal = "";
    if (i < len && html[i] === "=") {
      i++;
      while (i < len && /\s/.test(html[i])) {
        i++;
      }
      if (i < len && (html[i] === '"' || html[i] === "'")) {
        const quote = html[i];
        i++;
        const valStart = i;
        while (i < len && html[i] !== quote) {
          i++;
        }
        attrVal = html.slice(valStart, i);
        if (i < len && html[i] === quote) {
          i++;
        }
      } else {
        const valStart = i;
        while (i < len && !/[\s>]/.test(html[i])) {
          if (html[i] === "<") break;
          i++;
        }
        attrVal = html.slice(valStart, i);
      }
    }

    if (attrName && !(attrName in attrs)) {
      attrs[attrName] = attrVal;
    }
  }

  // Tag não fechada até EOF: descarta para evitar fragmento executável
  return null;
};

const sanitizeHtmlWithoutDom = (html: string): string => {
  const len = html.length;
  let i = 0;
  let out = "";
  let dropTagName: string | null = null;
  let dropDepth = 0;
  const openStack: string[] = [];

  while (i < len) {
    const ltIndex = html.indexOf("<", i);
    if (ltIndex === -1) {
      if (!dropTagName) {
        out += escapeHtmlText(html.slice(i));
      }
      break;
    }

    if (ltIndex > i && !dropTagName) {
      out += escapeHtmlText(html.slice(i, ltIndex));
    }

    if (!dropTagName && html.startsWith("<!--", ltIndex)) {
      const commentEnd = html.indexOf("-->", ltIndex + 4);
      i = commentEnd === -1 ? len : commentEnd + 3;
      continue;
    }

    if (!dropTagName && (html[ltIndex + 1] === "!" || html[ltIndex + 1] === "?")) {
      const declEnd = html.indexOf(">", ltIndex + 2);
      i = declEnd === -1 ? len : declEnd + 1;
      continue;
    }

    const parsed = parseHtmlTagAt(html, ltIndex);
    if (!parsed) {
      if (!dropTagName) {
        out += "&lt;";
      }
      i = ltIndex + 1;
      continue;
    }

    i = parsed.endIndex + 1;
    const { tagName, isClosing, isSelfClosing, attrs } = parsed;

    if (dropTagName) {
      if (tagName === dropTagName) {
        if (isClosing) {
          dropDepth--;
          if (dropDepth <= 0) {
            dropTagName = null;
            dropDepth = 0;
          }
        } else if (!isSelfClosing) {
          dropDepth++;
        }
      }
      continue;
    }

    if (DROP_WITH_CONTENT_TAGS.has(tagName)) {
      if (tagName !== "embed" && !isClosing && !isSelfClosing) {
        dropTagName = tagName;
        dropDepth = 1;
      }
      continue;
    }

    if (!ALLOWED_TAGS.has(tagName)) {
      continue;
    }

    if (isClosing) {
      const matchIdx = openStack.lastIndexOf(tagName);
      if (matchIdx !== -1) {
        while (openStack.length > matchIdx) {
          const popped = openStack.pop()!;
          out += `</${popped}>`;
        }
      }
      continue;
    }

    let serializedAttrs = "";
    if (tagName === "font" && attrs.size !== undefined) {
      const sizeVal = decodeHtmlEntities(attrs.size).trim();
      if (SAFE_FONT_SIZE_RE.test(sizeVal)) {
        serializedAttrs += ` size="${escapeAttrValue(sizeVal)}"`;
      }
    }
    if (
      (tagName === "span" || tagName === "p" || tagName === "div") &&
      attrs.style !== undefined
    ) {
      const safeStyle = sanitizeStyleAttribute(attrs.style);
      if (safeStyle) {
        serializedAttrs += ` style="${escapeAttrValue(safeStyle)}"`;
      }
    }

    out += `<${tagName}${serializedAttrs}>`;
    if (!VOID_ALLOWED_TAGS.has(tagName) && !isSelfClosing) {
      openStack.push(tagName);
    }
  }

  while (openStack.length > 0) {
    out += `</${openStack.pop()!}>`;
  }

  return out;
};

/**
 * Sanitiza HTML de anotações (contentEditable) por allowlist estrita:
 * preserva formatação segura (b, strong, i, em, u, br, p, div, font, span),
 * acentuação e emojis, removendo scripts, handlers inline (on*) e URIs perigosos.
 */
export const sanitizeAnnotationHtml = (html: string | undefined | null): string => {
  if (!html) return "";

  if (typeof DOMParser !== "undefined") {
    const parser = new DOMParser();
    const parsed = parser.parseFromString(html, "text/html");
    const outDoc = parsed.implementation.createHTMLDocument("");
    const container = outDoc.createElement("div");

    Array.from(parsed.body.childNodes).forEach((child) => {
      const sanitized = sanitizeDomNode(child, outDoc);
      if (sanitized) container.appendChild(sanitized);
    });

    return container.innerHTML;
  }

  return sanitizeHtmlWithoutDom(html);
};
