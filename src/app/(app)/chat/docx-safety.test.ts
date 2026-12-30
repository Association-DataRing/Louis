import { expect, it } from "vitest";
import { neutralizeDocx } from "./docx-safety";

it("neutralise symboles et liens piégés, sans toucher au reste", () => {
  const sym = (char: string) => ({ type: "symbol", char });
  const link = (target: string) => ({ targetMode: "External", target });
  const bad = sym('41;<img src=x onerror="alert(1)">');
  const good = sym("F0B7");
  const links = [
    link("javascript:alert(1)"),
    link(" JaVa\nScript:alert(1)"),
    link("data:text/html,x"),
    link("https://example.org/a"),
    link("mailto:a@example.org"),
  ];
  const cell: Record<string, unknown> = { children: [bad, good] };
  cell.parent = cell; // l'arbre de docx-preview est cyclique
  neutralizeDocx({ parts: [{ rels: links }, { body: { children: [cell] } }] });

  expect(bad.char).toBe("FFFD");
  expect(good.char).toBe("F0B7");
  expect(links.map((l) => l.target)).toEqual([
    "#",
    "#",
    "#",
    "https://example.org/a",
    "mailto:a@example.org",
  ]);
});
