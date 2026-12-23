/**
 * The books of CATSS Parallel, and the places where its files need more than
 * the general rules of spec.md. Places are lines of the declared files; a line
 * that no longer has the expected shape fails the reading.
 */

export interface ParallelFile {
  name: string;
  /** The book code of its headings. */
  code: string;
  /** The Hebrew book, or none where the Greek verse gives the only label. */
  hebrew?: string;
  greek: string;
  /** The chapter suffix of the second text of a book that Rahlfs prints in two texts. */
  suffix?: string;
  /** The chapter of headings that give only a verse. */
  chapter?: number;
  /** The Hebrew chapter and verse of a heading, where the numbers differ. */
  native?: (chapter: number, verse: number) => [number, number];
  /** The Greek chapter that holds a Hebrew chapter where no line says so. */
  greekChapter?: (chapter: number) => number;
}

const file = (
  name: string,
  code: string,
  hebrew: string | undefined,
  greek: string = hebrew!,
  more: Partial<ParallelFile> = {},
): ParallelFile => ({name, code, hebrew, greek, ...more});

export const FILES: readonly ParallelFile[] = [
  file('01.Genesis.par', 'Gen', 'Gen'),
  file('02.Exodus.par', 'Exod', 'Exod'),
  file('03.Lev.par', 'Lev', 'Lev'),
  file('04.Num.par', 'Num', 'Num'),
  file('05.Deut.par', 'Deut', 'Deut'),
  file('06.JoshB.par', 'JoshB', 'Josh'),
  file('07.JoshA.par', 'JoshA', 'Josh', 'Josh', {suffix: 'A'}),
  file('08.JudgesB.par', 'JudgB', 'Judg', 'Judg', {suffix: 'B'}),
  file('09.JudgesA.par', 'JudgA', 'Judg'),
  file('10.Ruth.par', 'Ruth', 'Ruth'),
  file('11.1Sam.par', '1Sam/K', '1Sam'),
  file('12.2Sam.par', '2Sam/K', '2Sam'),
  file('13.1Kings.par', '1/3Kgs', '1Kgs'),
  file('14.2Kings.par', '2/4Kgs', '2Kgs'),
  file('15.1Chron.par', '1Chr', '1Chr'),
  file('16.2Chron.par', '2Chr', '2Chr'),
  file('17.1Esdras.par', '1Esdr', undefined, '1Esd'),
  file('18.Esther.par', 'Esth', 'Esth', 'EsthGr'),
  file('18.Ezra.par', 'Ezr', 'Ezra'),
  file('19.Neh.par', 'Neh', 'Neh', 'Ezra', {
    greekChapter: chapter => chapter + 10,
  }),
  file('20.Psalms.par', 'Ps', 'Ps'),
  file('22.Ps151.par', 'Ps151', undefined, 'Ps', {chapter: 151}),
  // Rahlfs numbers the chapters 25-29 of the Hebrew 32-36.
  file('23.Prov.par', 'Prov', 'Prov', 'Prov', {
    greekChapter: chapter => chapter + (chapter >= 25 && chapter <= 29 ? 7 : 0),
  }),
  file('24.Qoh.par', 'Qoh', 'Eccl'),
  file('25.Cant.par', 'Song', 'Song'),
  file('26.Job.par', 'Job', 'Job'),
  file('27.Sirach.par', 'Sir', undefined, 'Sir'),
  file('28.Hosea.par', 'Hos', 'Hos'),
  file('29.Micah.par', 'Mic', 'Mic'),
  file('30.Amos.par', 'Amos', 'Amos'),
  file('31.Joel.par', 'Joel', 'Joel'),
  file('32.Jonah.par', 'Jonah', 'Jonah'),
  file('33.Obadiah.par', 'Obad', 'Obad'),
  file('34.Nahum.par', 'Nah', 'Nah'),
  file('35.Hab.par', 'Hab', 'Hab'),
  file('36.Zeph.par', 'Zeph', 'Zeph'),
  file('37.Haggai.par', 'Hag', 'Hag'),
  file('38.Zech.par', 'Zech', 'Zech'),
  file('39.Malachi.par', 'Mal', 'Mal'),
  file('40.Isaiah.par', 'Isa', 'Isa'),
  file('41.Jer.par', 'Jer', 'Jer'),
  file('42.Baruch.par', 'Bar', undefined, 'Bar'),
  // The Greek preface is numbered 1:1, and the verses of the chapter follow it.
  file('43.Lam.par', 'Lam', 'Lam', 'Lam', {
    native: (chapter, verse) =>
      chapter > 1 ? [chapter, verse] : verse > 1 ? [1, verse - 1] : [0, 1],
  }),
  file('44.Ezekiel.par', 'Ezek', 'Ezek'),
  file('45.DanielOG.par', 'Dan', 'Dan'),
  file('46.DanielTh.par', 'DanTh', 'Dan', 'Dan', {suffix: 'Th'}),
];

/** Lines without a tab between the columns: the first character of the Greek column. */
export const COLUMNS: Readonly<
  Record<string, Readonly<Record<number, string>>>
> = {
  '06.JoshB.par': {984: 'KAI', 1367: 'KAI', 3738: 'E)PES', 9518: 'E)N'},
};

/**
 * Headings that are missing, misplaced or wrong, by the line they stand on or
 * would stand before. `null` is a stray heading inside a verse, and `omit`
 * opens rows without a verse or without any Hebrew side.
 */
export const HEADINGS: Readonly<
  Record<string, Readonly<Record<number, string | null>>>
> = {
  '02.Exodus.par': {16285: null},
  '04.Num.par': {13708: '26:45'},
  '05.Deut.par': {2298: '4:25', 2317: '4:26', 13271: '28:64', 13295: '28:65'},
  '06.JoshB.par': {
    9520: null,
    9539: null,
    9546: null,
    10049: '22:21',
    10062: '22:22',
    10085: '22:23',
    10108: '22:24',
    10128: '22:25',
    10150: '22:26',
    10163: '22:27',
    10191: '22:28',
    10218: '22:29',
    10247: '22:30',
    10272: '22:31',
    10303: '22:32',
    10331: '22:33',
    10364: '22:34',
    11448: null,
  },
  '17.1Esdras.par': {1779: '3:24'},
  '20.Psalms.par': {8651: null},
  '23.Prov.par': {4932: null, 6886: null, 9797: null},
  '27.Sirach.par': {
    2: 'omit',
    28: 'omit',
    38: 'omit',
    65: 'omit',
    78: 'omit',
    96: 'omit',
    109: 'omit',
    126: 'omit',
    155: 'omit',
    847: '3:19',
    16898: 'omit',
  },
  '40.Isaiah.par': {12210: null},
  '44.Ezekiel.par': {
    14314: '34:27',
    14337: '34:28',
    19140: '44:18',
    19154: '44:19',
  },
  '45.DanielOG.par': {2192: null, 2244: null},
  '46.DanielTh.par': {4763: '7:20', 4786: '7:21'},
};

/**
 * The Greek verse of rows whose supplied number is missing, cut off, a slip or
 * outside the numbering of Rahlfs: first line, last line, chapter and verse.
 */
export const GREEK: Readonly<
  Record<string, readonly (readonly [number, number, string])[]>
> = {
  '02.Exodus.par': [
    [16260, 16260, '35:12'],
    [18093, 18096, '39:8'],
  ],
  '04.Num.par': [[3336, 3344, '6:23']],
  '06.JoshB.par': [[2167, 2168, '6:13']],
  '11.1Sam.par': [[11649, 11654, '24:1']],
  '13.1Kings.par': [
    [2929, 2932, '4:17'],
    [2935, 2951, '4:18'],
    [4205, 4207, '6:1'],
    [6850, 6850, '10:22'],
    [14346, 14346, '21:20'],
  ],
  '14.2Kings.par': [[7785, 7786, '15:19']],
  '17.1Esdras.par': [
    [563, 571, '1:32'],
    [1385, 1391, '2:20'],
    [1404, 1410, '2:21'],
    [1423, 1435, '2:23'],
    [1473, 1488, '2:26'],
    [2235, 2238, '4:34'],
    [2343, 2346, '4:39'],
    [2825, 2828, '5:10'],
    [3579, 3582, '5:57'],
    [3778, 3787, '5:71'],
    [3919, 3922, '6:8'],
    [4493, 4498, '7:5'],
    [4728, 4741, '8:5'],
    [4951, 4961, '8:18'],
    [5873, 5879, '8:77'],
    [5888, 5890, '8:78'],
    [5979, 5984, '8:84'],
  ],
  '20.Psalms.par': [
    [3943, 3943, '26:12'],
    [6775, 6775, '41:6'],
    [8489, 8489, '51:10'],
    [12706, 12708, '76:17'],
    [13889, 13889, '80:13'],
    [18394, 18394, '105:39'],
    [18751, 18751, '106:31'],
    [19758, 19764, '113:16'],
    [19767, 19773, '113:17'],
    [19776, 19782, '113:18'],
    [19785, 19791, '113:19'],
    [19794, 19803, '113:20'],
    [19806, 19811, '113:21'],
    [19814, 19819, '113:22'],
    [19822, 19827, '113:23'],
    [19830, 19836, '113:24'],
    [19839, 19848, '113:25'],
    [19851, 19857, '113:26'],
    [23470, 23474, '138:5'],
  ],
  '23.Prov.par': [[5212, 5219, '17:16']],
  '26.Job.par': [[735, 736, '3:2']],
  // Verses that Rahlfs does not number stand with the verse before them.
  '27.Sirach.par': [
    [848, 848, '3:18'],
    [910, 917, '3:24'],
    [1556, 1562, '5:15'],
    [3386, 3396, '11:14'],
    [3399, 3405, '11:14'],
    [3740, 3744, '12:7'],
    [4969, 4980, '16:14'],
    [4983, 4991, '16:14'],
  ],
  '40.Isaiah.par': [[16637, 16638, '53:3']],
  '41.Jer.par': [
    [3320, 3338, '7:27'],
    [9321, 9337, '23:7'],
    [9340, 9361, '23:8'],
    [10223, 10228, '25:6'],
    [12451, 12451, '36:26'],
    [13651, 13652, '38:39'],
    [15207, 15207, '41:13'],
    [20132, 20132, '26:10'],
  ],
  '44.Ezekiel.par': [[1443, 1446, '5:4']],
  '45.DanielOG.par': [
    [2682, 2682, '3:95'],
    [4007, 4060, '5:0'],
  ],
  '46.DanielTh.par': [
    [2039, 2047, '3:55'],
    [2048, 2054, '3:54'],
  ],
};
