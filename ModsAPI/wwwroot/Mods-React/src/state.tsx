import { createContext, useContext, useEffect, useState } from "react";
import type { Game, Session } from "./model";
import { readSession, saveSession } from "./session";
const Context = createContext<any>(null);
export function StateProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(readSession);
  const [game, setGameState] = useState<Game | null>(() => {
    try {
      return JSON.parse(localStorage.getItem("modcat.react.game") || "null");
    } catch {
      return null;
    }
  });
  useEffect(() => {
    const sync = () => setSession(readSession());
    window.addEventListener("modcat-session", sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener("modcat-session", sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  function setGame(g: Game) {
    setGameState(g);
    localStorage.setItem("modcat.react.game", JSON.stringify(g));
  }
  return (
    <Context.Provider
      value={{ session, logout: () => saveSession(null), game, setGame }}
    >
      {children}
    </Context.Provider>
  );
}
export function useStateContext(): {
  session: Session | null;
  logout: () => void;
  game: Game | null;
  setGame: (g: Game) => void;
} {
  return useContext(Context);
}
