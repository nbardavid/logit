import type { Question } from '../chat/model'

// What the preview's Claude asks with AskUserQuestion (see fixtures.ts, `?question`).

/** `?question`: two questions, the second a multi-select. */
export const QUESTIONS: Question[] = [
  {
    header: 'Scope',
    multiSelect: false,
    options: [
      { description: 'Only the files this branch touched.', label: 'Changed files' },
      { description: 'Slower, catches what the menus broke elsewhere.', label: 'Whole suite' },
    ],
    question: 'Which tests should I run?',
  },
  {
    header: 'Fixes',
    multiSelect: true,
    options: [
      { description: 'Commit nothing, list what fails.', label: 'Report only' },
      { description: 'Patch what fails in the menus.', label: 'Fix menus' },
      { description: 'Patch the snapshot files too.', label: 'Update snapshots' },
    ],
    question: 'What may I change?',
  },
]
/** `?question=images`: options to choose by eye, one of them a clip, and one with no picture. */
export const IMAGE_QUESTIONS = [
  {
    header: 'Submenu',
    multiSelect: false,
    options: [
      {
        description: 'Rest on the item a moment and it slides out.',
        label: 'Opens on hover (Recommended)',
        preview: 'shots/menu-after.png',
      },
      {
        description: 'One more click, nothing opens by accident.',
        label: 'Opens on click',
        preview: 'shots/menu-before.png',
      },
      { description: 'The menu stays one level deep.', label: 'No submenu at all' },
    ],
    question: 'Which menu do you prefer?',
  },
]
/** `?question=images3`: three pictures, one a clip and one missing. */
export const IMAGE_QUESTIONS_3 = [
  {
    header: 'Submenu',
    multiSelect: true,
    options: [
      { description: '', label: 'Hover', preview: 'shots/menu-after.png' },
      { description: 'As it moves.', label: 'Slide', preview: 'shots/submenu.mp4' },
      { description: 'Its file is gone.', label: 'Click', preview: 'shots/gone.png' },
    ],
    question: 'Which ones should I try?',
  },
]
/** `?question=images4`: four pictures, compared two by two. */
export const IMAGE_QUESTIONS_4 = [
  {
    header: 'Submenu',
    multiSelect: false,
    options: [
      {
        description: 'Rest on the item a moment.',
        label: 'Hover (Recommended)',
        preview: 'shots/menu-after.png',
      },
      { description: 'One more click.', label: 'Click', preview: 'shots/menu-before.png' },
      { description: 'As it moves.', label: 'Slide', preview: 'shots/submenu.mp4' },
      { description: 'One level deep.', label: 'Flat', preview: 'shots/menu-before.png' },
    ],
    question: 'Which menu do you prefer?',
  },
]
/** `?question=long`: one question at every limit (a long question, long labels, a 4th). */
export const LONG_QUESTIONS: Question[] = [
  {
    header: 'Migration',
    multiSelect: false,
    options: [
      {
        description:
          'Each workspace keeps its own folder and branch; the old sidebar state is read once at launch and written to the new store, then the old file is left where it is, untouched, in case someone goes back to an older build.',
        label: 'Read the old state once at launch, write it to the new store (Recommended)',
      },
      {
        description: 'Simpler, but everyone loses their pinned rows and their order.',
        label: 'Start from a clean store',
      },
      {
        description: 'Both stores live side by side for one release, then the old one goes.',
        label: 'Keep both for a release',
      },
      { description: '', label: 'Ask the owner first' },
    ],
    question:
      'The sidebar state moves to the new store in this release: how should the workspaces people already have get there, given that some of them still run an older build on another machine and share the same profile folder through a synced drive?',
  },
]
