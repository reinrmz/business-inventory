import { describe, expect, it } from "vitest";
import { compareNames, findSimilarProducts, normalizeName, similarity } from "./product-names";

describe("normalizeName", () => {
  it("lowercases, strips accents and punctuation, collapses spaces", () => {
    expect(normalizeName("  Éclat   d'Arpège!! ")).toBe("eclat d arpege");
    expect(normalizeName("D&G")).toBe("d and g");
    expect(normalizeName("Santal 33 (25%)")).toBe("santal 33 25");
  });
});

describe("similarity", () => {
  it("is 1 for equal strings and drops with edits", () => {
    expect(similarity("abc", "abc")).toBe(1);
    expect(similarity("boquet", "bouquet")).toBeCloseTo(6 / 7);
    expect(similarity("malone", "malnoe")).toBeCloseTo(5 / 6); // one swap = one edit
  });
});

describe("compareNames", () => {
  it("strong: same words in any order, case or accents", () => {
    expect(compareNames("hawas ICE", "Hawas Ice")).toBe("strong");
    expect(compareNames("Ice Hawas", "hawas ice")).toBe("strong");
    expect(compareNames("Éclat for men", "ECLAT for men")).toBe("strong");
    expect(compareNames("D&G", "D and G")).toBe("strong");
  });

  it("strong: same letters ignoring spaces", () => {
    expect(compareNames("Goodgirl", "Good Girl")).toBe("strong");
  });

  it("soft: one name's words are all in the other", () => {
    expect(compareNames("Aventus", "Imag + Aventus")).toBe("soft");
    expect(compareNames("Santal 33", "Santal 33 (25%)")).toBe("soft");
  });

  it("soft: near-identical spelling", () => {
    expect(compareNames("Blooming boquet", "Blooming Bouquet")).toBe("soft");
    expect(compareNames("Jo Malone", "Jo Malnoe")).toBe("soft");
  });

  it("whole words only", () => {
    expect(compareNames("Oil", "Soil")).toBeNull();
    expect(compareNames("Sea Oil", "Sea Soil")).toBeNull();
  });

  it("different words that merely look alike as strings are not flagged", () => {
    expect(compareNames("ECLAT for men", "ECLAT for women")).toBeNull();
  });

  it("numbers must agree for a spelling match", () => {
    expect(compareNames("Aventus 50ml", "Aventus 100ml")).toBeNull();
    expect(compareNames("Another 13", "Another 18")).toBeNull();
  });

  it("unrelated names", () => {
    expect(compareNames("Dior", "Delina")).toBeNull();
    expect(compareNames("Green apple", "Green Tea")).toBeNull();
    expect(compareNames("", "Dior")).toBeNull();
    expect(compareNames("!!!", "Dior")).toBeNull();
  });
});

describe("findSimilarProducts", () => {
  const products = [
    { id: 1, name: "Aventus", active: true },
    { id: 2, name: "Imag + Aventus", active: true },
    { id: 3, name: "aventus", active: false },
    { id: 4, name: "Dior", active: true },
  ];

  it("lists strong matches first and skips the product itself", () => {
    expect(findSimilarProducts("Aventus", products, 1).map((p) => [p.id, p.match])).toEqual([
      [3, "strong"],
      [2, "soft"],
    ]);
  });

  it("returns nothing for a new, distinct name", () => {
    expect(findSimilarProducts("Baccarat Rouge", products)).toEqual([]);
  });
});
