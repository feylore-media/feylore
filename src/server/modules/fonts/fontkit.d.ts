declare module "fontkit" {
  interface Font {
    familyName: string;
    fullName: string;
    postscriptName: string | null;
    preferredFamily?: string;
    variationAxes?: Record<
      string,
      { min: number; default: number; max: number; name?: string }
    >;
    "OS/2"?: {
      usWeightClass?: number;
      usWidthClass?: number;
      fsSelection?: number;
      typoFamily?: string;
    };
    head?: {
      macStyle?: number;
    };
  }

  function create(data: Buffer): Font;
  export default { create };
}
