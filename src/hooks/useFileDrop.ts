/** Área que recebe arquivos ou pastas arrastados do computador; ignora o arrastar interno (conversas, pastas). */
import { useEffect, useRef, useState, type DragEvent } from 'react';

export function useFileDrop(onFiles: (e: DragEvent) => void) {
  const [over, setOver] = useState(false);
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const external = (e: DragEvent) => e.dataTransfer.types.includes('Files');
  return {
    over,
    handlers: {
      // O WebKit não diz pra onde o cursor foi no dragleave: sem dragover por um instante, saiu.
      onDragOver: (e: DragEvent) => {
        if (!external(e)) return;
        e.preventDefault();
        setOver(true);
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => setOver(false), 400);
      },
      onDrop: (e: DragEvent) => {
        if (!external(e)) return;
        e.preventDefault();
        window.clearTimeout(timer.current);
        setOver(false);
        onFiles(e);
      },
    },
  };
}
