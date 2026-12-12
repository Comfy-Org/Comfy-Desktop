export interface KnownBug {
  area: string
  id: string
  seen: string
  summary: string
}

const SEEN = '2026-12-04, page e6fe2b1514ca'

export const KNOWN_BUGS: readonly KnownBug[] = [
  {
    area: 'real-ep',
    id: 'run-h3',
    seen: SEEN,
    summary: 'MiniMax H3 with Pictures 2 fails on Comfy Cloud: "MiniMax H3 supports batch size 1"'
  },
  {
    area: 'real-hdr',
    id: 'run-odd',
    seen: SEEN,
    summary: 'a 641 x 361 clip fails in libx264: "width not divisible by 2"'
  },
  {
    area: 'real-vg-free',
    id: 'example-first-frame-not-loaded',
    seen: SEEN,
    summary: 'Use on a first-frame example restores the prompt but not the frame'
  },
  {
    area: 'real-vg-free',
    id: 'hidden-frame-with-refs',
    seen: SEEN,
    summary:
      'a first frame added on LTX stays shown and cannot be removed after switching back to Pika'
  },
  {
    area: 'real-p2i-free',
    id: 'board-undo-only-last',
    seen: SEEN,
    summary: 'after removing two pictures from the Board, Undo brings back only the last'
  },
  {
    area: 'real-p2i-free',
    id: 'damaged-draft-loras-is-a-number',
    seen: SEEN,
    summary: 'a saved draft with "loras": 5 empties the model list and the project'
  },
  {
    area: 'real-p2i-hunches',
    id: 'size-carried-to-other-model',
    seen: SEEN,
    summary: 'MiniMax 21:9 (6272 x 2688) follows to Z-Image Turbo as a custom size it cannot make'
  },
  {
    area: 'real-p2i-hunches',
    id: 'qwen-cfg-empty-after-toggle',
    seen: SEEN,
    summary: 'Qwen CFG stays empty after the negative prompt is removed and added again'
  },
  {
    area: 'real-p2i-hunches',
    id: 'edit-long-side-over-16384',
    seen: SEEN,
    summary: 'a 16385 x 8 picture imports, then every edit is refused by a hidden width box'
  },
  {
    area: 'real-p2i-hunches',
    id: 'edit-own-minimax-output',
    seen: SEEN,
    summary: 'a MiniMax H3 picture at its default size is over the 20 MB edit upload limit'
  },
  {
    area: 'real-p2i-hunches',
    id: 'quit-mid-run',
    seen: SEEN,
    summary: 'Desktop closed mid-run: no picture and no trace of the run, but it was charged'
  },
  {
    area: 'real-p2i-queue',
    id: 'offline-lost-run-charged',
    seen: SEEN,
    summary: 'a run that failed with "Failed to fetch" gave no picture but was charged'
  },
  {
    area: 'real-p2i-tools',
    id: 'variation-use-prompt-returns-boilerplate',
    seen: SEEN,
    summary: '"Use prompt" on a variation inserts the variation boilerplate, not the card text'
  },
  {
    area: 'real-ep',
    id: 'alpha-kept',
    seen: SEEN,
    summary: 'the see-through part of a PNG is pasted back as solid black'
  },
  {
    area: 'real-ps',
    id: 'flash-sound',
    seen: SEEN,
    summary: 'Seedance 2.5 Flash returns no sound although the source clip has some'
  }
]

export function knownBug(area: string, id: string): KnownBug | undefined {
  return KNOWN_BUGS.find((bug) => bug.area === area && bug.id === id)
}
