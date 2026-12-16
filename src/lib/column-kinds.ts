// Single-column choices shared by the board commands and Column Center.
export const columnTypes = [
  "status", "priority", "label", "people", "doc", "numbers", "timeline", "date", "text", "long-text",
  "connect", "mirror", "checkbox", "link", "world-clock", "item-id", "phone", "location", "files",
  "tags", "vote", "rating", "creation-log", "last-updated", "auto-number", "progress", "button",
  "dropdown", "week", "formula", "country", "color", "time-tracking", "hour", "email", "dependencies",
] as const;

export function defaultColumnOptions(type: string): string[] | undefined {
  switch (type) {
    case "status": return ["To Do", "In Progress", "Blocked", "In Review", "Done"];
    case "priority": return ["Low", "Medium", "High", "Critical"];
    case "label": return ["New Listing", "Recreation", "Relist"];
    case "dropdown": return ["Airbnb", "Booking", "Vrbo"];
  }
}
