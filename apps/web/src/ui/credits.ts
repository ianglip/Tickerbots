/**
 * What the game is built with that others made: the fonts and the code its files carry. The Credits
 * list in the options (Credits.tsx) names each with its licence, and `scripts/licences.ts` writes
 * their full notices to `public/licences.txt` from the packages' own licence files.
 *
 * The code is every package that ends up in a build, the ones a dependency brings with it included
 * (React's scheduler, dnd kit's helpers, the playbook's zod). A new dependency gets an entry here:
 * `npm test` fails while one of the web client's has none, or while licences.txt is behind.
 */
export interface Credit {
  /** Its name, as its makers write it. */
  name: string;
  /** What the game uses it for, in a few plain words. */
  use: string;
  /** Who holds the copyright, as the licence file names them. */
  by: string;
  /** The licence's own name. */
  licence: string;
  /** The packages it is installed as. */
  pkgs: string[];
}

export const FONTS: Credit[] = [
  {
    name: 'Atkinson Hyperlegible Next',
    use: 'The type of everything you read',
    by: 'The Atkinson Hyperlegible Next Project Authors',
    licence: 'SIL Open Font License 1.1',
    pkgs: ['@fontsource-variable/atkinson-hyperlegible-next'],
  },
  {
    name: 'Oxanium',
    use: 'The type of the headings and the big numbers',
    by: 'The Oxanium Project Authors',
    licence: 'SIL Open Font License 1.1',
    pkgs: ['@fontsource-variable/oxanium'],
  },
];

export const CODE: Credit[] = [
  {
    name: 'React and React DOM',
    use: 'Draw every screen',
    by: 'Meta Platforms, Inc. and affiliates',
    licence: 'MIT License',
    pkgs: ['react', 'react-dom', 'scheduler'],
  },
  {
    name: 'Zustand',
    use: 'Keeps the state of the game',
    by: 'Paul Henschel',
    licence: 'MIT License',
    pkgs: ['zustand'],
  },
  {
    name: 'dnd kit',
    use: 'Carries a ticket or a part across the board',
    by: 'Claudéric Demers',
    licence: 'MIT License',
    pkgs: ['@dnd-kit/core', '@dnd-kit/sortable', '@dnd-kit/utilities', '@dnd-kit/accessibility'],
  },
  {
    name: 'Zod',
    use: 'Checks that a playbook or a fund is well formed',
    by: 'Colin McDonnell',
    licence: 'MIT License',
    pkgs: ['zod'],
  },
  {
    name: 'd3-hierarchy',
    use: 'Lays the tickets of a playbook out as a tree',
    by: 'Mike Bostock',
    licence: 'ISC License',
    pkgs: ['d3-hierarchy'],
  },
  {
    name: 'idb-keyval',
    use: 'Saves the game in this browser',
    by: 'Jake Archibald',
    licence: 'Apache License 2.0',
    pkgs: ['idb-keyval'],
  },
  {
    name: 'Comlink',
    use: 'Runs sessions beside the page, so the screen stays quick',
    by: 'Google Inc.',
    licence: 'Apache License 2.0',
    pkgs: ['comlink'],
  },
];

/** The organ in the music: recordings, not a package. Its licence asks for no notice. */
export const ORGAN = {
  name: 'Unitra B-11 transistor organ',
  from: 'the Caveman Cosmonaut samples by Karoryfer Samples',
  licence: 'CC0 1.0',
};

/** Where the full notices are: a plain file of the site. */
export const NOTICES = '/licences.txt';
