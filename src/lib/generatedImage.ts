// Imagem gerada pelo GPT dentro do texto da resposta (scripts/chat-images.mjs).
const GENERATED = /!\[[^\]]*\]\(anexo:[^\s()]+\)/g;

/** Texto puro pra copiar, citar e resumir em card: o endereço interno da imagem não serve fora do painel. */
export const plainImages = (text: string) => text.replace(GENERATED, '[imagem]');
