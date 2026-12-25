// Makes elements without ever turning text into HTML.

/** el("p", { class: "soft" }, "text", child) */
export function el(tag, attributes = {}, ...children) {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    if (name === "onclick") element.addEventListener("click", value);
    else if (value !== null && value !== undefined && value !== false) element.setAttribute(name, value === true ? "" : value);
  }
  element.append(...children.filter((child) => child !== null && child !== undefined));
  return element;
}

const SVG = "http://www.w3.org/2000/svg";
const PATHS = {
  phone: "M6 3h4l2 5-2.500 1.700a12 12 0 0 0 4.800 4.800L16 12l5 2v4a3 3 0 0 1-3 3A15 15 0 0 1 3 6a3 3 0 0 1 3-3z",
  look: "M10.500 4a6.500 6.500 0 1 0 0 13 6.500 6.500 0 0 0 0-13zM15.500 15.500 21 21",
  tick: "M4 12.500 9.500 18 20 6.500",
  missed: "M4 14c5-4 11-4 16 0l-2.500 3-3-1.500v-2.200a9 9 0 0 0-5 0v2.200l-3 1.500zM8 4l4 4 4-4",
  noprice: "M4 5h16v14H4zM8 12h8",
  unsure: "M8.500 9a3.500 3.500 0 1 1 5 3.200c-1 .500-1.500 1-1.500 2.300M12 18.200v.300",
  clock: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3.500 2.500",
  stop: "M5 5l14 14M19 5 5 19",
  dot: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z",
};
/** A picture that sits beside words, so screen readers skip it. */
export function icon(name) {
  const svg = document.createElementNS(SVG, "svg");
  for (const [key, value] of Object.entries({ viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) svg.setAttribute(key, value);
  const path = document.createElementNS(SVG, "path");
  path.setAttribute("d", PATHS[name]);
  svg.append(path);
  return svg;
}
