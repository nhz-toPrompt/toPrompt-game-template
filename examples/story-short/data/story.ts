/**
 * "The Lantern Keeper" — a ~5 minute branching story. Each node lives in a location (= a Phaser scene).
 * A node either offers choices, or continues to `next`, or picks the first matching `branch`, or ends.
 */
export type Location = 'Harbor' | 'Forest' | 'Cave' | 'Lighthouse';
export type Flag = 'oil' | 'spark' | 'embers' | 'glowstone' | 'lensTip' | 'helpedMaro' | 'scarfGiven';
export type Ending = 'good' | 'bittersweet' | 'lost';

export interface Effects { set?: Flag[]; unset?: Flag[]; courage?: number }
export interface Choice extends Effects { id: string; label: string; next: string; requires?: Flag[] }
export interface Branch { requires?: Flag[]; next: string }
export interface StoryNode extends Effects {
  location: Location;
  speaker?: string;
  text: string;
  choices?: Choice[];
  next?: string;
  branch?: Branch[];
  end?: Ending;
}

export const START = 'start';

export const PLACE_NAMES: Record<Location, string> = {
  Harbor: 'Gullhaven harbor',
  Forest: 'Pinewood',
  Cave: 'The sea cave',
  Lighthouse: 'Gull Point light',
};

export const ITEM_NAMES: Partial<Record<Flag, string>> = { oil: 'Lamp oil', spark: 'Tinderbox', embers: 'Embers', glowstone: 'Glowstone' };

export const STORY: Record<string, StoryNode> = {
  start: {
    location: 'Harbor', speaker: 'Narrator',
    text: 'Dusk in Gullhaven. The wind off the sea smells of iron, and the lighthouse on Gull Point stands dark.',
    next: 'ilse',
  },
  ilse: {
    location: 'Harbor', speaker: 'Ilse',
    text: 'Wren… the lantern. I let the oil run dry, and my hands shake too much for the flint. You will have to light it tonight.',
    choices: [
      { id: 'yes', label: '"I\'ll do it."', next: 'ilse_yes', courage: 1 },
      { id: 'doubt', label: '"Me? I\'ve never lit it alone."', next: 'ilse_doubt' },
    ],
  },
  ilse_yes: {
    location: 'Harbor', speaker: 'Ilse',
    text: 'That\'s my apprentice. Oil from Maro, a spark from the forest. And hurry — there\'s a sail out past the reef.',
    next: 'square',
  },
  ilse_doubt: {
    location: 'Harbor', speaker: 'Ilse',
    text: 'Neither had I, once. You need oil, a spark, and the nerve to climb. Maro has oil. The forest has flint, if you know where to look.',
    next: 'square',
  },
  square: {
    location: 'Harbor', speaker: 'Narrator',
    text: 'The harbor is all slapping ropes and shouting. Maro is wrestling with his boat\'s mooring line, and losing.',
    choices: [
      { id: 'help', label: 'Help Maro tie down his boat', next: 'maro_help', set: ['helpedMaro'], courage: 1 },
      { id: 'ask', label: 'Ask Maro for oil straight away', next: 'maro_bargain' },
      { id: 'forest', label: 'Skip it and take the forest path', next: 'harbor_leave' },
    ],
  },
  maro_help: {
    location: 'Harbor', speaker: 'Maro',
    text: 'Ha! Strong hands for a lantern pup. There — she\'ll hold. Now what brings you down here in this?',
    next: 'maro_gift',
  },
  maro_gift: {
    location: 'Harbor', speaker: 'Maro',
    text: 'Oil for Gull Point? You saved my boat, I\'ll save your ship. A full can — mind you don\'t spill it on the stairs.',
    set: ['oil'],
    next: 'harbor_leave',
  },
  maro_bargain: {
    location: 'Harbor', speaker: 'Maro',
    text: 'Lamp oil? Oil\'s dear in a storm, little keeper. What have you got for me?',
    choices: [
      { id: 'scarf', label: 'Give him your wool scarf', next: 'maro_scarf', set: ['oil', 'scarfGiven'] },
      { id: 'nets', label: 'Promise to mend his nets all week', next: 'maro_nets', set: ['oil'] },
      { id: 'none', label: '"Never mind. I\'ll manage."', next: 'harbor_leave' },
    ],
  },
  maro_scarf: {
    location: 'Harbor', speaker: 'Maro',
    text: '…Fine, fine. Here\'s your oil. Your neck\'ll freeze up on that tower, mind.',
    next: 'harbor_leave',
  },
  maro_nets: {
    location: 'Harbor', speaker: 'Maro',
    text: 'A week of nets! Done. Go on, before I change my mind.',
    next: 'harbor_leave',
  },
  harbor_leave: {
    location: 'Harbor', speaker: 'Narrator',
    text: 'Rain starts, thin and sideways. The path to the forest climbs behind the chapel.',
    next: 'forest',
  },
  forest: {
    location: 'Forest', speaker: 'Narrator',
    text: 'Under the pines the storm is only a roar overhead. Fireflies drift between the trunks.',
    choices: [
      { id: 'fireflies', label: 'Follow the fireflies', next: 'hollow' },
      { id: 'hut', label: 'Look for the charcoal burner\'s hut', next: 'hut' },
    ],
  },
  hollow: {
    location: 'Forest', speaker: 'Narrator',
    text: 'They lead you to a hollow oak. Inside, wrapped in oilcloth: an old tinderbox, the initials I.V. scratched in the lid.',
    choices: [
      { id: 'take', label: 'Take it — Ilse must have left it here', next: 'tinder', set: ['spark'], courage: 1 },
      { id: 'leave', label: 'Leave it. It isn\'t yours.', next: 'tinder_leave' },
    ],
  },
  tinder: {
    location: 'Forest', speaker: 'Narrator',
    text: 'The flint is dry. The steel bites clean. Somewhere above, thunder rolls like a cart on cobbles.',
    next: 'fork',
  },
  tinder_leave: {
    location: 'Forest', speaker: 'Narrator',
    text: 'You close the hollow. A firefly lands on your knuckle, blinks twice, and floats off toward the cliffs.',
    next: 'fork',
  },
  hut: {
    location: 'Forest', speaker: 'Brannock',
    text: 'A spark? I\'ve embers in the pot — but they\'ll be dead long before you reach the Point.',
    choices: [
      { id: 'embers', label: 'Ask for the embers anyway', next: 'embers', set: ['embers'] },
      { id: 'cliffs', label: 'Ask him about the way to the Point', next: 'brannock_cave' },
    ],
  },
  embers: {
    location: 'Forest', speaker: 'Brannock',
    text: 'Stubborn. Here, in the clay pot. Keep it out of the rain, and blow on it now and then.',
    next: 'fork',
  },
  brannock_cave: {
    location: 'Forest', speaker: 'Brannock',
    text: 'There\'s a cave under the Point. Old folk say a moth lives there that makes its own light. Nonsense, probably.',
    next: 'fork',
  },
  fork: {
    location: 'Forest', speaker: 'Narrator',
    text: 'Two ways to Gull Point: the cliff road, quick and exposed, or down through the sea cave.',
    choices: [
      { id: 'cave', label: 'Take the sea cave', next: 'cave' },
      { id: 'cliff', label: 'Take the cliff road', next: 'cliff', courage: 1 },
    ],
  },
  cliff: {
    location: 'Forest', speaker: 'Narrator',
    text: 'The wind tries to peel you off the rock. You crawl the last stretch on hands and knees, salt in your teeth.',
    branch: [{ requires: ['embers'], next: 'embers_out' }, { next: 'arrive' }],
  },
  embers_out: {
    location: 'Forest', speaker: 'Narrator',
    text: '…and the embers in Brannock\'s pot hiss, and go grey in the rain.',
    unset: ['embers'],
    next: 'arrive',
  },
  cave: {
    location: 'Cave', speaker: 'Narrator',
    text: 'The sea cave glitters. Every drip rings like a tiny bell. Something pale flutters at the edge of the dark.',
    next: 'moth',
  },
  moth: {
    location: 'Cave', speaker: 'The Moth',
    text: 'A keeper with no light. How very funny. Tell me, little keeper — do you want light, or do you want to be brave?',
    choices: [
      { id: 'light', label: '"Light, please."', next: 'moth_light', set: ['glowstone'] },
      { id: 'brave', label: '"Brave. Light is my job."', next: 'moth_brave', set: ['lensTip'], courage: 2 },
    ],
  },
  moth_light: {
    location: 'Cave', speaker: 'The Moth',
    text: 'Then take this stone. It glows for as long as someone is kind to you. It is not much — but it is not nothing.',
    next: 'cave_exit',
  },
  moth_brave: {
    location: 'Cave', speaker: 'The Moth',
    text: 'Good answer. Then here is a secret instead: the lens upstairs is crusted with salt. Wipe it, and even a small flame carries far.',
    next: 'cave_exit',
  },
  cave_exit: {
    location: 'Cave', speaker: 'Narrator',
    text: 'The tunnel tips upward into a stair of wet stone, and then — the cold iron door at the foot of the lighthouse.',
    next: 'arrive',
  },
  arrive: {
    location: 'Lighthouse', speaker: 'Narrator',
    text: 'One hundred and twelve steps. The storm hammers the glass. Far out, the sail is almost on the reef.',
    next: 'lantern',
  },
  lantern: {
    location: 'Lighthouse', speaker: 'Narrator',
    text: 'The great lantern sits cold. You set down everything you have brought.',
    branch: [
      { requires: ['oil', 'spark'], next: 'light_full' },
      { requires: ['oil', 'embers'], next: 'light_embers' },
      { requires: ['glowstone'], next: 'light_glow' },
      { requires: ['oil'], next: 'oil_only' },
      { next: 'dark' },
    ],
  },
  light_full: {
    location: 'Lighthouse', speaker: 'Narrator',
    text: 'Oil in the reservoir. A spark — two — and the wick catches. The lantern breathes, then blazes.',
    branch: [{ requires: ['lensTip'], next: 'end_best' }, { next: 'end_good' }],
  },
  light_embers: {
    location: 'Lighthouse', speaker: 'Narrator',
    text: 'You blow on Brannock\'s embers until your head spins. A glow, a flicker — the oil-soaked wick takes the flame.',
    branch: [{ requires: ['lensTip'], next: 'end_best' }, { next: 'end_good' }],
  },
  oil_only: {
    location: 'Lighthouse', speaker: 'Narrator',
    text: 'Oil, but nothing to light it with. Your hands search the cold brass for a match that isn\'t there.',
    next: 'dark',
  },
  end_best: {
    location: 'Lighthouse', speaker: 'Narrator',
    text: 'You scrub the salt from the lens with your sleeve and the beam leaps out across the water, white and sure. The sail turns. By midnight six soaked sailors are cheering your name in the harbor.',
    end: 'good',
  },
  end_good: {
    location: 'Lighthouse', speaker: 'Narrator',
    text: 'The beam is blurred by salt, but it reaches. The sail turns, late, and scrapes past the reef with its hull groaning. Everyone lives. Ilse says it\'s the best first night a keeper ever had.',
    end: 'good',
  },
  light_glow: {
    location: 'Lighthouse', speaker: 'Narrator',
    text: 'You set the Moth\'s stone in the lantern. Its glow is small, but the great lens gathers it into a pale beam. The ship limps in hours later, mast gone, crew alive.',
    end: 'bittersweet',
  },
  dark: {
    location: 'Lighthouse', speaker: 'Narrator',
    text: 'You stand at the cold glass waving your arms as the sail slides toward the reef. At dawn the crew is found clinging to the rocks — alive, barely. Next time, Ilse says, you\'ll be ready.',
    end: 'lost',
  },
};
