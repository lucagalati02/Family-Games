/**
 * Typed answers and what should happen to them, against packs/sample.json.
 * Per question: "typed=N" must count as answer N (1-based); wrong ones must not count at all.
 */
export const CORPUS: Record<string, { right: string; wrong: string }> = {
  'q-houseplant': {
    right: 'water=1|not enough water=1|Not Enough Water!=1|no water=1|needs water=1|needs more water=1|thirsty=1|im not enough water=1|forgot to water me=1|the sun=2|too much sun=2|Too much SUN=2|sunburn=2|to much sun=2|too sunny=2|the cat=3|cat=3|cats=3|a kitty=3|my cat chewing me=3|wrong pot=4|the pot is too small=4|small pot=4|being ignored=5|ignoring me=5|ignored=5|nobody talks to me=5|being ignred=5|bad music=6|the music=6|loud music=6|terrible songs=6',
    wrong: 'too much water|no sun|not enough sun|dog|the mailman|soil|bugs|dust|cold|heat|the window|neighbours|hat|car|pots and pans|my owner',
  },
  'q-kitchen': {
    right: 'gingerbread=1|gingerbred=1|ginger bread house=1|a gingerbread house=1|gingerbread man=1|a big gingerbread house with candy=1|Gingerbread Houses=1|cookie house=1|hot chocolate=2|hot chocolat=2|cocoa=2|hot cocoa=2|chocolate hot=2|cookies=3|sugar cookies=3|christmas cookies=3|sugar cookie=3|apple pie=4|apple pies=4|aple pie=4|pumpkin pie=5|pumpkin=5|pumpkin pies=5|a big mess=6|mess=6|a mess=6',
    wrong: 'house|chocolate|turkey|soup|ham|cake|bread|eggnog|stew|pizza|a tree|dinner|salad|hot dog',
  },
  'q-retriever': {
    right: 'mail carrier=1|mailman=1|the mail man=1|postman=1|postal worker=1|butcher=2|a butcher=2|butchers=2|security guard=3|guard=3|guard dog=3|security=3|bouncer=3|surgeon=4|a surgeon=4|surgeon doctor=4|doctor=4|sergeon=4|librarian=5|a librarian=5|libarian=5',
    wrong: 'chef|teacher|pilot|driver|police|firefighter|dentist|lawyer|baker|vet|barber|cat sitter|library|male',
  },
  'q-moon': {
    right: 'snacks=1|snack=1|food=1|some snacks=1|oxygen=2|oxigen=2|oxygen tank=2|air=2|space suit=3|spacesuit=3|a space suit=3|astronaut suit=3|camera=4|my camera=4|cameras=4|phone=4|flag=5|a flag=5|the flag=5',
    wrong: 'water|rocket|helmet|book|toothbrush|map|money|a friend|music|rope|shovel|hair|bag',
  },
  'q-vacuum': {
    right: 'stairs=1|the stairs=1|stair=1|staircase=1|steps=1|socks=2|a sock=2|dirty socks=2|cables=3|cable=3|cords=3|wires=3|phone charger=3|poop=4|dog mess=4|dog poo=4|pet accident=4|water=5|a puddle=5|spills=5|liquid=5',
    wrong: 'cats|carpet|the couch|children|hair|walls|furniture|rug|shoes|the dog|batteries|dirt|table legs',
  },
  'q-guests': {
    right: 'laundry=1|dirty laundry=1|dirty clothes=1|washing=1|dirty dishes=2|dishes=2|the dirty plates=2|bills=3|bill=3|mail=3|paperwork=3|snacks=4|the good food=4|candy=4|yourself=5|myself=5|yoursel=5',
    wrong: 'money|shoes|the dog|photos|diary|toys|trash|underwear drawer|a body|pets|jewellery|the tv|magazines',
  },
  'q-snowday': {
    right: 'sleeps in=1|sleep=1|sleeping in=1|stays in bed=1|builds a snowman=2|snowman=2|make a snowman=2|build snow man=2|goes sledding=3|sledding=3|sled=3|go tobogganing=3|snowball fight=4|snowballs=4|a snowball fight=4|watches tv=5|tv=5|cartoons=5|watch television=5',
    wrong: 'eats breakfast|cries|homework|reads|skiing|skating|hot chocolate|goes to school|video games|shovels|dances|calls a friend|snow',
  },
  'q-drumkit': {
    right: 'library=1|a library=1|libary=1|the librery=1|church=2|a church=2|chapel=2|hospital=3|the hospital=3|hosptial=3|clinic=3|the bath=4|bathtub=4|bathroom=4|shower=4|funeral=5|a funeral=5|funerals=5|memorial=5',
    wrong: 'school|office|museum|bedroom|beach|movies|restaurant|car|park|concert|the moon|zoo|bus',
  },
  'q-zombie': {
    right: 'brains=1|brain=1|some brains=1|deodorant=2|deoderant=2|perfume=2|bandages=3|bandaids=3|band aids=3|toothbrush=4|tooth paste=4|a toothbrush=4|new clothes=5|clothes=5|shirt=5',
    wrong: 'milk|eggs|meat|arms|soap|blood|flesh|shoes|bread|a coffin|glue|teeth|hats|brain food for thought|bananas',
  },
  'q-alarm': {
    right: 'five more minutes=1|5 more minutes=1|five more=1|snooze=1|shut up=2|shutup=2|be quiet=2|hush=2|already=3|so soon=3|i hate you=4|hate you=4|i hate u=4|not today=5|today no not=5',
    wrong: 'good morning|thank you|yes|wake up|go away|leave me alone|five|more|today|stop|no|hello|ten more hours',
  },
  'q-birthday': {
    right: 'socks=1|sock=1|a pair of socks=1|soap=2|bath set=2|candle=3|a candle=3|candles=3|candel=3|underwear=4|underware=4|boxers=4|fruitcake=5|fruit cake=5',
    wrong: 'money|a book|chocolate|a tie|perfume|a mug|toys|gift card|flowers|a plant|sweater|calendar',
  },
};
