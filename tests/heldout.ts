/**
 * A second set of paraphrases and near misses, written before the meaning model was first run.
 * No answer wording was changed to suit it.
 * Same format as corpus.ts.
 */
export const HELDOUT: Record<string, { right: string; wrong: string }> = {
  'q-houseplant': { right: 'dehydration=1|too much sunlight=2|kitten=3|my container is cramped=4|nobody pays attention to me=5|awful tunes=6', wrong: 'fertiliser|aphids|the dark|too cold|a mouse|the radio being off' },
  'q-kitchen': { right: 'cocoa drink=2|biscuits=3|biscuit=3|apple tart=4|a huge mess=6', wrong: 'coffee|roast beef|salad dressing|cheese|a phone call|gravy' },
  'q-retriever': { right: 'letter carrier=1|meat cutter=2|night watchman=3|operating doctor=4|library assistant=5', wrong: 'gardener|plumber|judge|waiter|fisherman|nurse' },
  'q-moon': { right: 'something to eat=1|breathing tank=2|pressure suit=3|a photo camera=4|a banner=5', wrong: 'ladder|sunglasses|pillow|a map of earth|fuel|torch' },
  'q-vacuum': { right: 'stairways=1|stockings=2|electric cords=3|animal droppings=4|wet floors=5', wrong: 'the broom|dust|crumbs|a lamp|the bed|pet hair' },
  'q-guests': { right: 'unwashed clothing=1|unwashed plates=2|unpaid invoices=3|sweets=4|me=5', wrong: 'the remote|a ladder|the car keys|a blanket|the vacuum|soap' },
  'q-snowday': { right: 'stays asleep=1|make snow people=2|sledge=3|throw snow at friends=4|watch a movie on the telly=5', wrong: 'does chores|eats lunch|goes swimming|reads a book|takes a bath|rides a bike' },
  'q-drumkit': { right: 'a reading room=1|cathedral=2|medical ward=3|washroom=4|burial service=5', wrong: 'garage|basement|a party|garden|a gym|the pub' },
  'q-zombie': { right: 'human brains=1|antiperspirant=2|plasters=3|dental floss=4|fresh outfit=5', wrong: 'fingers|ketchup|a shovel|coffee|a gravestone|sunscreen' },
};
