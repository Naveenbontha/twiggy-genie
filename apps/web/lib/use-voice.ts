"use client";
import { useEffect, useRef, useState } from "react";

/** Speech in and out through the browser. `supported` is false where it has no recogniser. */
export function useVoice(onHeard: (text: string) => void) {
  const recogniser = useRef<any>(null);
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [error, setError] = useState("");
  const heard = useRef(onHeard);
  heard.current = onHeard;

  useEffect(() => {
    const Recognition = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;
    if (!Recognition) return;
    const r = new Recognition();
    r.lang = "en-IN";
    r.onresult = (e: any) => heard.current(e.results[0][0].transcript);
    r.onerror = (e: any) => { if (e.error !== "no-speech" && e.error !== "aborted") setError(e.error === "not-allowed" ? "Allow the microphone to talk to Genie." : "Voice input is not working right now."); };
    r.onend = () => setListening(false);
    recogniser.current = r;
    setSupported(true);
    return () => { r.abort(); speechSynthesis.cancel(); };
  }, []);

  const toggle = () => {
    if (listening) return recogniser.current.stop();
    speechSynthesis.cancel();
    setError("");
    recogniser.current.start();
    setListening(true);
  };
  const speak = (text: string) => {
    const u = new SpeechSynthesisUtterance(text.replace(/[*_#`]/g, "").replace(/₹\s?/g, "rupees "));
    u.lang = "en-IN";
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
  };
  return { supported, listening, error, toggle, speak };
}
