/** The BERT "uncased" tokenizer the meaning model was trained with. */
export function wordpiece(vocabText: Record<string, number>) {
  const vocab = new Map(Object.entries(vocabText));
  const id = (token: string) => vocab.get(token)!;

  return (text: string): number[] => {
    const words = text
      .normalize('NFD').replace(/\p{M}/gu, '')
      .toLowerCase()
      // Punctuation and symbols are words of their own.
      .replace(/[\p{P}$+<=>^`|~]|(\p{Script=Han})/gu, ' $& ')
      .split(/\s+/)
      .filter(Boolean);
    const out = [id('[CLS]')];
    for (const word of words) {
      const pieces: number[] = [];
      let start = 0;
      while (start < word.length && word.length <= 100) {
        let end = word.length;
        while (end > start && !vocab.has((start ? '##' : '') + word.slice(start, end))) end--;
        if (end === start) break;
        pieces.push(id((start ? '##' : '') + word.slice(start, end)));
        start = end;
      }
      out.push(...(start === word.length ? pieces : [id('[UNK]')]));
    }
    out.push(id('[SEP]'));
    return out;
  };
}
