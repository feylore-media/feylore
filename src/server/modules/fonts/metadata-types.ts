export interface FontMetadataResult {
  familyName: string;
  fullName: string;
  postscriptName: string | null;
  weightMin: number;
  weightMax: number;
  style: "normal" | "italic" | "oblique";
  stretch: number;
  isVariable: boolean;
  axes: Record<string, unknown> | null;
}
