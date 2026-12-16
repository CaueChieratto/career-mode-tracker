const BLOCKED_TAGS = new Set([
  "SCRIPT",
  "STYLE",
  "IFRAME",
  "OBJECT",
  "EMBED",
  "LINK",
  "META",
]);

function stripDangerousAttributes(el: Element) {
  for (const attr of Array.from(el.attributes)) {
    const name = attr.name.toLowerCase();
    if (
      name.startsWith("on") ||
      name === "style" ||
      name === "class" ||
      name === "color" ||
      name === "face" ||
      name === "size"
    ) {
      el.removeAttribute(attr.name);
    }
  }
}

export function sanitizeAnnotationHtml(rawHtml?: string): string {
  if (!rawHtml || !rawHtml.trim()) return "";

  if (typeof DOMParser === "undefined") {
    return rawHtml.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  }

  const doc = new DOMParser().parseFromString(rawHtml, "text/html");
  const body = doc.body;
  if (!body || !body.textContent?.trim()) return "";

  const walk = (node: Element) => {
    for (const child of Array.from(node.children)) {
      if (BLOCKED_TAGS.has(child.tagName.toUpperCase())) {
        child.remove();
        continue;
      }
      stripDangerousAttributes(child);
      walk(child);

      const tag = child.tagName.toUpperCase();
      if (
        (tag === "P" || tag === "DIV" || tag === "LI") &&
        !child.textContent?.trim()
      ) {
        child.remove();
      }
    }
  };

  walk(body);
  return body.innerHTML.trim();
}

export function extractAnnotationPlainText(rawHtml?: string): string {
  const sanitized = sanitizeAnnotationHtml(rawHtml);
  if (!sanitized) return "";

  if (typeof DOMParser === "undefined") {
    return sanitized.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  }

  const doc = new DOMParser().parseFromString(sanitized, "text/html");
  const lines = Array.from(doc.body.childNodes)
    .map((node) => (node.textContent || "").trim())
    .filter(Boolean);

  return lines.join("\n") || (doc.body.textContent || "").trim();
}
