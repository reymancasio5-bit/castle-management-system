// saxen exposes JavaScript only. These are the parser events used by the import reader.
declare module "saxen" {
  export class Parser {
    on(event: "openTag", callback: (tag: string, getAttributes: () => Record<string, string>, decode: (text: string) => string) => void): void;
    on(event: "closeTag", callback: (tag: string) => void): void;
    parse(xml: string): void;
  }
}
