export type RoutineJob = "quality" | "frontend" | "backend" | "api" | "docker";

export type Selection = {
  jobs: RoutineJob[];
  changeClass: string;
  reasons: string[];
  conservative: boolean;
};

export function selectRoutineChecks(files: string[]): Selection;
