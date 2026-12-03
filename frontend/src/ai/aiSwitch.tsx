import type { ComponentType } from 'react';

// ON/OFF switch for all assistant features. With it OFF every workflow still works by hand.
const KEY = 'ts_ai_off';

export const isAIOn = (): boolean => {
  try {
    return localStorage.getItem(KEY) !== '1';
  } catch {
    return true;
  }
};

export const setAIOn = (on: boolean): void => {
  try {
    if (on) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, '1');
  } catch {
    /* storage unavailable: nothing to persist */
  }
  location.reload();
};

export function withAI<P extends object>(Component: ComponentType<P>): ComponentType<P> {
  return function WithAI(props: P) {
    return isAIOn() ? <Component {...props} /> : null;
  };
}
