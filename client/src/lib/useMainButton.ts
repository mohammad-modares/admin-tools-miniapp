/**
 * Show Telegram's MainButton while a form is open, mirroring its submit
 * button. Outside Telegram this is a no-op — the in-page button is the
 * only submit path there.
 */
import { useEffect, useRef } from 'react';
import {
  hideMainButton,
  isTelegram,
  offMainButtonClick,
  onMainButtonClick,
  showMainButton,
} from './telegram';

export function useMainButton(
  label: string,
  onClick: () => void,
  enabled: boolean,
): void {
  const onClickRef = useRef(onClick);
  onClickRef.current = onClick;
  useEffect(() => {
    if (!enabled || !isTelegram()) return;
    const handler = (): void => {
      onClickRef.current();
    };
    showMainButton(label);
    onMainButtonClick(handler);
    return () => {
      offMainButtonClick(handler);
      hideMainButton();
    };
  }, [label, enabled]);
}
