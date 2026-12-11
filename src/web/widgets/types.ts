export type WidgetSurfaceId = "home" | "stats" | "profile";

export type MediaModule =
  | "books"
  | "audiobooks"
  | "music"
  | "movies"
  | "tv"
  | "ttrpg";

export interface GridSize {
  w: number;
  h: number;
}

export interface WidgetDefinition {
  id: string;
  version: number;
  name: string;
  supportedSurfaces: WidgetSurfaceId[];
  defaultSize: GridSize;
  minSize: GridSize;
  maxSize?: GridSize;
  resizable: boolean;
  movable: boolean;
  allowMultiple: boolean;
  supportedModules?: MediaModule[];
  requiredCapabilities?: string[];
}

export interface WidgetInstance {
  instanceId: string;
  definitionId: string;
  config?: Record<string, unknown>;
}
