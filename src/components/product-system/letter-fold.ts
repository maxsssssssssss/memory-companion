// Distances along the top and right edges are in the original 80-unit
// viewBox. Preserve the settled and pointer poses (0..14) exactly.
export function letterFold(d: number, flat = 0) {
  const extra = Math.max(0, d - 14);
  // The loose tip travels further into the sheet than the two tangencies.
  // The returning cubic shares its tangent with the first (SVG S).
  const tipX = 22 - 1.32 * d + .14 * extra - 8 * flat;
  const tipY = 62 + 1.1 * d - .15 * extra + 8 * flat;
  const lip = `M${-d} 0C${25 - d} 1 ${12 - 1.36 * d + .48 * extra} ${50 + .6 * d + .25 * extra} ${tipX} ${tipY}S76 ${57 + d - .32 * extra} 80 ${80 + d}`;
  const fold = `Q80 ${69 + d} 76 ${65 + d}L${15 - d} 4Q${11 - d} 0 ${-d} 0Z`;
  const shade = `M${9 - d} 0C${30 - d} 10 ${4 - 1.6 * d + .44 * extra} ${59 + d} ${tipX + 4 + .09 * d} ${tipY + 4 + .13 * d}S70 ${60 + d} 80 ${80 + d}V${63 + d}Z`;
  return { lip, turn: lip + fold, shade };
}

// Only this small, already rendered patch changes shape. Neither the SVG
// viewport nor the fibre tile is scaled as the flap opens.
export function letterCorner(card: HTMLElement) {
  const face = card.querySelector<SVGPathElement>("[data-fold]")!;
  const lip = card.querySelector<SVGPathElement>("[data-lip]")!;
  const shade = card.querySelector<SVGPathElement>("[data-shade]")!;
  const sheet = card.querySelector<HTMLElement>("[data-sheet]")!;
  const light = card.querySelector<SVGLinearGradientElement>("linearGradient")!;
  const paper = card.querySelector<SVGUseElement>("[data-paper-tone]")!;
  return {
    get lift() { return Number(face.dataset.lift ?? 0); },
    paint(d: number, flat = 0, wash = flat) {
      const shape = letterFold(d, flat);
      face.dataset.lift = String(d);
      face.setAttribute("d", shape.turn);
      lip.setAttribute("d", shape.lip);
      shade.setAttribute("d", shape.shade);
      const bend = Math.min(d, 14) + Math.max(0, d - 14) * .32;
      light.setAttribute("x2", String(.77 - bend * .005 + .13 * flat));
      light.setAttribute("y2", String(.23 - bend * .004 + .09 * flat));
      paper.setAttribute("opacity", String(wash * .94));
      // 26cqi is the width of the 80-unit SVG. Track the same diagonal.
      sheet.style.setProperty("--cut", (22.75 + d * .325) + "cqi");
    }
  };
}
