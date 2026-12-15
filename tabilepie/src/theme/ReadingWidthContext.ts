import { createContext } from "react";

// Inline SVG attachments are measured before the surrounding native Text is laid out.
export const ReadingWidthContext = createContext<number | undefined>(undefined);
