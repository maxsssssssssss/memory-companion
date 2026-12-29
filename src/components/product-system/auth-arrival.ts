import { createContext, type ReactNode, type RefObject } from "react";

// Single-use, scoped to the current tab's route tree. Importing this small
// channel on the public page doesn't pull in the four space controllers.
type Arrival = { account: string; surface: ReactNode };
export const AuthArrival = createContext<RefObject<Arrival | null> | null>(null);
export type { Arrival };
