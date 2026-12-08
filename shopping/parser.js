/*
 * Hebrew shopping-list text parser.
 * Turns free speech / dictated text such as
 *   "צריך לקנות חלב, 2 לחם, קילו עגבניות וגבינה צהובה"
 * into items: [{name:'חלב'}, {name:'לחם', qty:'2'}, {name:'עגבניות', qty:'קילו'}, {name:'גבינה צהובה'}]
 * Also detects simple commands: "קניתי ...", "מחק ...", "רשימה חדשה".
 * Works in the browser (window.ShopParser) and in Node (module.exports) for tests.
 */
(function (root) {
  'use strict';

  var CATEGORIES = [
    { id: 'produce', name: 'פירות וירקות', icon: '🥬' },
    { id: 'bakery', name: 'לחם ומאפים', icon: '🥖' },
    { id: 'dairy', name: 'מוצרי חלב וביצים', icon: '🧀' },
    { id: 'meat', name: 'בשר, עוף ודגים', icon: '🍗' },
    { id: 'pantry', name: 'מזווה ובישול', icon: '🥫' },
    { id: 'snacks', name: 'חטיפים ומתוקים', icon: '🍫' },
    { id: 'drinks', name: 'משקאות', icon: '🥤' },
    { id: 'frozen', name: 'קפואים', icon: '🧊' },
    { id: 'home', name: 'ניקיון וטואלטיקה', icon: '🧴' },
    { id: 'other', name: 'שונות', icon: '🛒' }
  ];

  // Common grocery words and phrases, by category.
  var DICT = {
    produce: 'עגבניות|עגבנייה|עגבניה|עגבניות שרי|מלפפונים|מלפפון|בצל|בצלים|בצל ירוק|בצל סגול|שום|תפוחי אדמה|תפוח אדמה|בטטה|בטטות|גזר|פלפל|פלפלים|פלפל אדום|פלפל צהוב|פלפל ירוק|פלפל חריף|חסה|כרוב|כרוב לבן|כרוב סגול|כרובית|ברוקולי|קישואים|קישוא|חציל|חצילים|פטריות|תירס|לימון|לימונים|ליים|תפוחים|תפוח|תפוחי עץ|בננות|בננה|תפוזים|תפוז|קלמנטינות|מנדרינות|אשכוליות|אבוקדו|ענבים|אבטיח|מלון|אגסים|אגס|אפרסקים|נקטרינות|שזיפים|משמשים|דובדבנים|תותים|תות|אוכמניות|פטרוזיליה|כוסברה|שמיר|נענע|בזיליקום|רוזמרין|סלק|צנון|צנוניות|דלעת|ג\'ינג\'ר|כורכום טרי|קולרבי|סלרי|שומר|תרד|עלי בייבי|רוקט|נבטים|תמרים|מנגו|אננס|קיווי|רימונים|רימון|תאנים|פפאיה|ליצ\'י|פסיפלורה|פירות|ירקות|ירק|עשבי תיבול|לוף|ארטישוק|אפונה טרייה|שעועית ירוקה טרייה',
    bakery: 'לחם|לחם מלא|לחם לבן|לחם אחיד|לחם שיפון|לחם כוסמין|לחם קל|לחם פרוס|לחמניות|לחמנייה|לחמניה|פיתות|פיתה|חלה|חלות|באגט|בגט|טורטיות|טורטייה|לאפות|לאפה|קרואסונים|קרואסון|בורקס|ג\'בטה|מאפים|מאפה|בייגל|בייגלים|לחמניות המבורגר|לחמניות נקניקייה|פרנה|עוגה|עוגת שמרים|רוגלך',
    dairy: 'חלב|חלב סויה|חלב שקדים|חלב שיבולת שועל|חלב עמיד|חלב דל לקטוז|חלב 3%|חלב 1%|גבינה|גבינות|גבינה צהובה|גבינה לבנה|גבינה בולגרית|גבינה מלוחה|גבינת שמנת|גבינת עזים|גבינת פטה|גבינה מגורדת|גבינה מגוררת|פטה|קוטג\'|קוטג|שמנת|שמנת חמוצה|שמנת מתוקה|שמנת לבישול|שמנת להקצפה|יוגורט|יוגורטים|יוגורט יווני|מעדנים|מעדן|חמאה|מרגרינה|ביצים|ביצה|לבנה|צפתית|פרמזן|מוצרלה|ריקוטה|מסקרפונה|לבן|אשל|יופלה|דנונה|מילקי|שוקו|פודינג|קפיר|ברי|קממבר|עמק|טל העמק|גאודה',
    meat: 'עוף|עוף שלם|חזה עוף|חזה הודו|שניצל|שניצלים|כרעיים|שוקיים|כנפיים|כנפי עוף|פרגיות|ירכיים|כבד|כבדי עוף|לבבות|בשר|בשר טחון|בשר בקר|בקר|כבש|טלה|צלעות|אסאדו|סטייק|סטייקים|אנטריקוט|פילה בקר|שייטל|צלי|גולאש|קציצות|נקניקיות|נקניקייה|נקניק|נקניק סלמי|סלמי|פסטרמה|הודו|קבב|המבורגר|המבורגרים|דג|דגים|סלמון|אמנון|דניס|לברק|בורי|מושט|פילה|פילה דג|פילה סלמון|נתחי עוף|שווארמה|טונה טרייה|שרימפס',
    pantry: 'חומץ תפוחים|חומץ אורז|חומץ יין|שוקולד צ\'יפס|פסטה פנה|פסטה ספגטי|פסטה פוזילי|פסטה מלאה|אורז|אורז בסמטי|אורז פרסי|אורז מלא|פסטה|ספגטי|פנה|לזניה|ניוקי|אטריות|קוסקוס|פתיתים|בורגול|קינואה|עדשים|עדשים כתומות|עדשים שחורות|שעועית|שעועית לבנה|חומוס|גרגירי חומוס|טחינה|טחינה גולמית|קמח|קמח לבן|קמח מלא|קמח תופח|קורנפלור|סוכר|סוכר חום|סוכר וניל|סוכרזית|ממתיק|מלח|מלח גס|פלפל שחור|פלפל לבן|פפריקה|כמון|כורכום|קינמון|אורגנו|תבלינים|תבלין|זעתר|שמן|שמן זית|שמן קנולה|שמן חמניות|ספריי שמן|חומץ|חומץ בלסמי|קטשופ|מיונז|חרדל|רוטב|רוטב עגבניות|רוטב סויה|רוטב פסטה|רסק|רסק עגבניות|עגבניות מרוסקות|טונה|קופסת טונה|תירס שימורים|זיתים|מלפפונים חמוצים|חמוצים|דבש|סילאן|ריבה|ממרח|ממרח שוקולד|שוקולד למריחה|נוטלה|חמאת בוטנים|קורנפלקס|דגני בוקר|שיבולת שועל|גרנולה|קפה|קפה שחור|נס קפה|נס|קפסולות|קפסולות קפה|תה|תה ירוק|קקאו|אבקת אפייה|שמרים|סודה לשתייה|תמצית וניל|וניל|אגוזים|אגוזי מלך|שקדים|צימוקים|פירורי לחם|פנקו|מרק|אבקת מרק|ציר|ציר עוף|קרקרים|פריכיות|פתי בר|מצות|שימורים|אפונה וגזר|פול|קמח מצה|סחוג|חריסה|עמבה|מטבוחה|סלט חצילים|סלטים|קרם קוקוס|חלב קוקוס|ג\'לי|אינסטנט פודינג',
    snacks: 'במבה|ביסלי|חטיפים|חטיף|שוקולד|שוקולד מריר|שוקולד חלב|עוגיות|ופלים|וופלים|ופל|מסטיק|סוכריות|צ\'יפס|תפוצ\'יפס|דוריטוס|בייגלה|פופקורן|גרעינים|פיצוחים|חטיפי אנרגיה|חטיף אנרגיה|חטיפי דגנים|קליק|מרשמלו|פסק זמן|קינדר|אפרופו|תפוצ\'יפס|קרמבו|ממתקים|חלבה|רוגעלך',
    drinks: 'מים|מים מינרליים|מים מינרלים|בקבוקי מים|סודה|קולה|קוקה קולה|קולה זירו|ספרייט|פאנטה|מיץ|מיץ תפוזים|מיץ ענבים|מיץ תפוחים|מיץ לימון|תפוזינה|פריגת|פטל|סירופ|בירה|בירות|יין|יין אדום|יין לבן|תירוש|וודקה|ויסקי|שתייה|שתייה קלה|משקה|משקה אנרגיה|תה קר|נביעות|שוופס|אייס קפה',
    frozen: 'גלידה|גלידות|ארטיק|ארטיקים|ירקות קפואים|אפונה|שעועית ירוקה|תירס קפוא|פיצה|פיצה קפואה|מלאווח|ג\'חנון|בצק עלים|בצק פילו|צ\'יפס קפוא|קרח|קוביות קרח|אדממה|כרובית קפואה|פירות קפואים|שניצל תירס|בורקס קפוא|קובה|כופתאות|אצבעות דג',
    home: 'נייר טואלט|טישו|ממחטות|מגבונים|מגבונים לחים|מגבות נייר|נייר סופג|סבון|סבון כלים|נוזל כלים|סבון ידיים|אבקת כביסה|ג\'ל כביסה|נוזל כביסה|מרכך כביסה|קפסולות כביסה|אקונומיקה|שקיות זבל|שקיות אשפה|שקיות|ספוגים|ספוג|סקוטש|מטליות|מטלית|שמפו|מרכך|מרכך שיער|ג\'ל רחצה|סבון גוף|משחת שיניים|מברשת שיניים|מברשות שיניים|חוט דנטלי|מי פה|דאודורנט|תחבושות|טמפונים|חיתולים|מטרנה|נייר כסף|ניילון נצמד|נייר אפייה|תבניות|תבניות חד פעמיות|כלים חד פעמיים|צלחות חד פעמיות|כוסות חד פעמיות|סכו"ם חד פעמי|מפיות|נוזל לניקוי|נוזל לרצפה|מסיר שומנים|מסיר אבנית|טבליות למדיח|מלח למדיח|נוזל הברקה|קיסמים|סוללות|נורות|נורה|אלכוג\'ל|קרם ידיים|קרם הגנה|קרם|סכיני גילוח|קצף גילוח|צמר גפן|מקלוני אוזניים|פלסטרים|אוכל לחתול|אוכל לכלב|חול לחתול|מטהר אוויר|נרות|גפרורים|מצית|שקיות הקפאה|שקיות סנדוויץ\''
  };

  // Words that typically take a following "flavour" word: "יוגורט תות", "עוגיות שוקולד".
  var HEADS = setOf('עוגיות|עוגה|עוגת|יוגורט|יוגורטים|מיץ|רוטב|חטיף|חטיפי|ממרח|גלידה|גלידת|תה|אבקת|תמצית|שמן|סבון|נוזל|ג\'ל|מרכך|טבליות|מעדן|מעדני|משקה|ריבה|ריבת|קרם|ופלים|וופלים|ופל|דגני|פודינג|מחית|רסק|ציר|מרק|גבינת|סירופ|פתיתי|קרקרים|בורקס|שניצל|שניצלים|נקניקיות|קציצות|פיצה|מלאווח|כופתאות|שוקולד|ארטיק|קובה|פשטידת|פשטידה|קרואסון|קרואסונים|סלט|מרקים|קורנפלקס|דגני');
  var FLAVORS = setOf('שוקולד|וניל|תות|תותים|בננה|בננות|תפוזים|תפוז|ענבים|תפוחים|תפוח|לימון|לימונים|אפרסק|אגסים|מנגו|אננס|פטל|קפה|קרמל|אגוזים|שקדים|זית|זיתים|עגבניות|נענע|דבש|קוקוס|גבינה|פטריות|תרד|תפוחי אדמה|בטטה|עוף|בקר|ירקות|בצל|שום|פירות|דובדבן|דובדבנים|רימונים|הודו|סויה|תירס|טופו|כבש|קינמון|סלמון|טונה|חמאה|שמנת|דגים|דג|שעועית|חומוס|עדשים|ירוק|גזר|אשכוליות|אשכולית|ברוקולי|כרובית|קישואים|חצילים|סלק|משמש|משמשים|שזיפים|תמרים|אוכמניות|פסיפלורה|ליים|קיווי|מלון|אבטיח|אגס|אפרסקים|גויאבה|ג\'ינג\'ר|פיסטוק|לוז|חלבה');

  // Describing words (colours) that always belong to the item before them: "בצל לבן", "אורז לבן".
  // Some are items on their own too ("לבן", "לבנה"); see attachModifier().
  var MODIFIERS = setOf(
    'לבן|לבנה|לבנים|לבנות|סגול|סגולה|סגולים|סגולות|אדום|אדומה|אדומים|אדומות|' +
    'ירוק|ירוקה|ירוקים|ירוקות|צהוב|צהובה|צהובים|צהובות|שחור|שחורה|שחורים|שחורות|' +
    'כתום|כתומה|כתומים|כתומות|חום|חומה|חומים|חומות|ורוד|ורודה|ורודים|ורודות|' +
    'כחול|כחולה|כחולים|כחולות|אפור|אפורה|שקוף|שקופה|שקופות|זהוב|זהובה|כהה|בהיר|בהירה');

  // The animal a cut comes from: "גרון הודו", "כתף בקר", "סטייק סלמון", "אצבעות דגים".
  var SPECIES = setOf('עוף|הודו|בקר|עגל|טלה|כבש|אווז|ברווז|סלמון|אמנון|דניס|לברק|בורי|מושט|טונה|בקלה|הליבוט|נסיכה|פורל|שרימפס|דג|דגים');
  // ...of these, the ones that never take another animal after them ("עוף הודו" is two items).
  var ANIMALS = setOf('עוף|הודו|בקר|עגל|טלה|כבש|אווז|ברווז|סלמון|אמנון|דניס|לברק|בורי|מושט|טונה|בקלה|הליבוט|נסיכה|פורל|שרימפס');

  // Tokens dropped anywhere.
  var GLOBAL_FILLERS = setOf('את|בבקשה|לרשימה|לרשימת|ברשימה|לקניות|הקניות|לסופר|מהסופר|לי|לנו|תודה|אוקיי|אוקי|יאללה|אה|אמ|אממ|אהה|אהם|שם');
  // Tokens dropped at the beginning of a segment.
  var LEADING_FILLERS = setOf('תוסיף|תוסיפי|תוסיפו|הוסף|הוסיפי|להוסיף|תכניס|תכניסי|הכנס|תרשום|תרשמי|רשום|רשמי|תכתוב|תכתבי|כתוב|תשים|תשימי|שים|צריך|צריכה|צריכים|צריכות|לקנות|תקנה|תקני|תקנו|קנה|קני|אני|אנחנו|יש|חסר|חסרה|חסרים|חסרות|נגמר|נגמרה|נגמרו|אין|עוד|קצת|גם|טוב|ו|רשימת|קניות|מה|וגם|ואז|אחר|כך|כמה|גם|תביא|תביאי|תביאו|להביא|הבא|תקח|תקחי|תיקח|תיקחי|קח|קחי|לקחת|תזכיר|תזכירי|לזכור|נא|רוצה|רוצים|הנה|תרשמי|תכתבי|בוא|בואי');
  var SEPARATOR_TOKENS = setOf('גם|וגם|ואז|ועוד|and|פסיק|נקודה|ופסיק');

  var NUMBER_WORDS = {
    'אחד': '1', 'אחת': '1', 'שניים': '2', 'שנים': '2', 'שתיים': '2', 'שתים': '2', 'שני': '2', 'שתי': '2',
    'שלוש': '3', 'שלושה': '3', 'שלושת': '3', 'ארבע': '4', 'ארבעה': '4', 'ארבעת': '4',
    'חמש': '5', 'חמישה': '5', 'חמשת': '5', 'שש': '6', 'שישה': '6', 'ששת': '6',
    'שבע': '7', 'שבעה': '7', 'שבעת': '7', 'שמונה': '8', 'שמונת': '8', 'תשע': '9', 'תשעה': '9', 'תשעת': '9',
    'עשר': '10', 'עשרה': '10', 'עשרת': '10', 'תריסר': '12', 'חצי': '½', 'רבע': '¼'
  };
  var UNITS = {
    'קילו': 'קילו', 'קג': 'קילו', 'קילוגרם': 'קילו', 'גרם': 'גרם', 'ליטר': 'ליטר', 'ליטרים': 'ליטר',
    'חבילה': 'חבילה', 'חבילת': 'חבילה', 'חבילות': 'חבילות', 'בקבוק': 'בקבוק', 'בקבוקים': 'בקבוקים', 'בקבוקי': 'בקבוקים',
    'קופסה': 'קופסה', 'קופסת': 'קופסה', 'קופסא': 'קופסה', 'קופסאות': 'קופסאות', 'קופסות': 'קופסאות',
    'שקית': 'שקית', 'מגש': 'מגש', 'מגשים': 'מגשים', 'מגשי': 'מגשים', 'יחידה': 'יחידה', 'יחידות': 'יחידות',
    'ארגז': 'ארגז', 'ארגזים': 'ארגזים', 'שישייה': 'שישייה', 'שישיה': 'שישייה', 'שישיית': 'שישייה', 'שישיות': 'שישיות',
    'פחית': 'פחית', 'פחיות': 'פחיות', 'קרטון': 'קרטון', 'קרטונים': 'קרטונים', 'זוג': 'זוג', 'זוגות': 'זוגות',
    'צרור': 'צרור', 'צרורות': 'צרורות', 'גביע': 'גביע', 'גביעים': 'גביעים', 'גביעי': 'גביעים', 'מארז': 'מארז', 'מארזים': 'מארזים'
  };
  // "שקיות" is a unit only when a number came before it ("2 שקיות במבה"), otherwise it is an item word.
  var WEAK_UNITS = setOf('שקיות');

  // Words that begin with ו but are not "and + word".
  var VAV_EXCEPTIONS = /^(ו?ופל|ו?ואפל|וניל|ו?ודק|ו?ויסק|וזלין|ויטמ|ויסוצק|ורד|וואק|ווק|ואזה|וופל|ופלים)/;

  var COMMANDS = [
    { type: 'bought', re: /^(?:אני\s+)?(?:כבר\s+)?(?:קניתי|קנינו|קנית|קנו|לקחתי|לקחנו|סמן|תסמן|תסמני|סמני|נקנה|נקנו)(?:\s+(?:כבר|את))*\s+/ },
    { type: 'remove', re: /^(?:יש\s+כבר|יש\s+לנו\s+כבר|תמחק|תמחקי|מחק|מחקי|למחוק|תוריד|תורידי|הורד|הורידי|להוריד|תסיר|תסירי|הסר|הסירי|להסיר|בטל|תבטל|תבטלי)(?:\s+(?:את|מהרשימה|מהרשימה\s+את))*\s+/ }
  ];
  var NEW_LIST_RE = /^(?:(?:תתחיל|תתחילי|התחל|תפתח|תפתחי|פתח|תעשה|תעשי|צור|תיצור)\s+)?רשימה\s+חדשה$/;

  function setOf(str) {
    var s = Object.create(null);
    str.split('|').forEach(function (w) { s[key(w)] = true; });
    return s;
  }

  // Display cleanup: remove niqqud, unify quote marks, collapse spaces.
  function clean(s) {
    return String(s == null ? '' : s)
      .replace(/[֑-ׇ]/g, '')
      .replace(/[׳’‘`´]/g, "'")
      .replace(/[״“”„]/g, '"')
      .replace(/\s+/g, ' ')
      .trim();
  }

  // Matching key: like clean() but also drops quotes and stray punctuation, lower-cases latin.
  function key(s) {
    return clean(s)
      .replace(/['"]/g, '')
      .replace(/[^א-ת0-9a-zA-Z%.½¼\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
  }

  // ----- Known vocabulary -----
  var dictCat = Object.create(null);   // key -> category id
  var known = Object.create(null);     // key -> true (words and phrases)
  var extraKnown = Object.create(null); // learned from the user (catalog)
  var standalone = Object.create(null); // single words the user has bought as items of their own
  var MAX_PHRASE = 4;

  Object.keys(DICT).forEach(function (cat) {
    DICT[cat].split('|').forEach(function (w) {
      var k = key(w);
      if (!k) return;
      if (!dictCat[k]) dictCat[k] = cat;
      known[k] = true;
    });
  });

  // names: every item name the user has used; bought: the ones actually bought at least once.
  function learn(names, bought) {
    extraKnown = Object.create(null);
    standalone = Object.create(null);
    (names || []).forEach(function (n) {
      var k = key(n);
      if (k && k.split(' ').length <= MAX_PHRASE) extraKnown[k] = true;
    });
    (bought || []).forEach(function (n) {
      var k = key(n);
      if (k && k.indexOf(' ') === -1) standalone[k] = true;
    });
  }

  function isKnown(k) { return !!(known[k] || extraKnown[k]); }

  function numberValue(tok) {
    var k = key(tok);
    if (/^\d+([.,]\d+)?$/.test(k)) return k.replace(',', '.');
    if (/^\d+\/\d+$/.test(tok)) return tok;
    if (NUMBER_WORDS[k]) return NUMBER_WORDS[k];
    return null;
  }
  function unitValue(tok) {
    var k = key(tok);
    return UNITS[k] || (WEAK_UNITS[k] ? k : null);
  }

  function guessCategory(name) {
    var k = key(name);
    if (!k) return 'other';
    if (dictCat[k]) return dictCat[k];
    var words = k.split(' ');
    // longest known phrase starting at the first word
    for (var len = Math.min(MAX_PHRASE, words.length); len >= 1; len--) {
      var p = words.slice(0, len).join(' ');
      if (dictCat[p]) return dictCat[p];
    }
    for (var i = 1; i < words.length; i++) {
      if (dictCat[words[i]] && !FLAVORS[words[i]]) return dictCat[words[i]];
    }
    // simple plural / singular / ה prefix guesses
    var w = words[0];
    var variants = [w + 'ים', w + 'ות', w.replace(/ים$|ות$/, ''), w.replace(/ה$/, 'ות'), w.replace(/^ה/, '')];
    for (var v = 0; v < variants.length; v++) if (dictCat[variants[v]]) return dictCat[variants[v]];
    for (var j = 1; j < words.length; j++) if (dictCat[words[j]]) return dictCat[words[j]];
    return 'other';
  }

  // ----- Parsing -----

  // Split on explicit separators: commas, periods, new lines, bullets, " - ".
  function splitChunks(text) {
    return String(text == null ? '' : text)
      .replace(/[\u0591-\u05C7]/g, '')
      .replace(/[!?;:،]/g, ',')
      .replace(/\.(?!\d)/g, ',')
      .split(/[,\n\r\u2022]+|\s[-–]\s|\s\+\s|\s&\s/)
      .map(clean)
      .filter(Boolean);
  }

  // Break a chunk into tokens, turning "ו"-prefixed words into a separator (null) + word.
  function tokenize(chunk) {
    var out = [];
    chunk.split(/\s+/).forEach(function (t) {
      var k = key(t);
      if (!k) return;
      if (GLOBAL_FILLERS[k]) return;
      if (SEPARATOR_TOKENS[k] || k === 'ו') { out.push(null); return; }
      var vavWord = k.charAt(0) === 'ו' && k.length >= 3 && !isKnown(k) && !MODIFIERS[k] && !VAV_EXCEPTIONS.test(k);
      var vavNumber = /^ו ?\d/.test(k);
      if (vavWord || vavNumber) {
        out.push(null);
        var rest = t.replace(/^ו-?/, '');
        var rk = key(rest);
        if (rk && !GLOBAL_FILLERS[rk] && !SEPARATOR_TOKENS[rk]) out.push(rest);
        return;
      }
      out.push(t);
    });
    return out;
  }

  function stripLeading(tokens) {
    while (tokens.length && LEADING_FILLERS[key(tokens[0])]) tokens.shift();
    return tokens;
  }

  function longestPhrase(tokens, i) {
    for (var len = Math.min(MAX_PHRASE, tokens.length - i); len >= 1; len--) {
      var slice = tokens.slice(i, i + len);
      if (slice.indexOf(null) !== -1) continue;
      var k = key(slice.join(' '));
      if (isKnown(k)) return len;
    }
    return 0;
  }

  function canAttach(cur, phraseKey) {
    if (!cur || cur.words.length !== 1) return false;
    var hk = key(cur.words[0]);
    if (HEADS[hk] && FLAVORS[phraseKey]) return true;
    // A cut, dish or unknown word followed by an animal: "גרון הודו", "כתף בקר", "סלט טונה".
    // (Only the built-in dictionary decides "unknown": a word learned from a split item stays a head.)
    if (SPECIES[phraseKey] && !ANIMALS[hk] && hk !== phraseKey &&
        (dictCat[hk] === 'meat' || HEADS[hk] || !known[hk])) return true;
    // A word that is not an item by itself takes the word after it: "גרון הודו", "אבקת סוכר",
    // "סלט כרוב", "גבינת ריקוטה". Words the user has bought on their own stay separate
    // ("קשקבל חלב" is two items once קשקבל was bought before).
    if (!known[hk] && !standalone[hk] && !MODIFIERS[hk] && !/\d/.test(hk)) return true;
    return false;
  }

  // Should a describing word join the current item ("בצל" + "לבן")?
  // Not after another describing word ("לבן לבנה" is two items), and a word that is also an
  // item ("לבן") stays its own item after one of the same kind ("חלב לבן" = milk and leben).
  function attachModifier(cur, mk) {
    if (!cur || !cur.words.length) return false;
    if (MODIFIERS[key(cur.words[cur.words.length - 1])]) return false;
    if (dictCat[mk] && guessCategory(cur.words.join(' ')) === dictCat[mk]) return false;
    return true;
  }

  function qtyToString(q) {
    if (!q) return '';
    if (q.num && q.unit) return q.num + ' ' + q.unit;
    return q.num || q.unit || '';
  }

  // Segment a run of tokens (no separators inside) into items.
  function segment(tokens) {
    tokens = stripLeading(tokens.slice());
    var items = [];
    var cur = null;
    var pending = null; // {num, unit}
    var n = tokens.length;
    var i = 0;

    function startItem(words) {
      cur = { words: words.slice(), qty: qtyToString(pending) };
      pending = null;
      items.push(cur);
    }

    while (i < n) {
      var tok = tokens[i];
      var phraseLen = longestPhrase(tokens, i);
      var num = numberValue(tok);
      var unit = unitValue(tok);
      var weak = WEAK_UNITS[key(tok)];

      if (phraseLen < 2 && num !== null) {
        if (i === n - 1 && cur && !cur.qty) { cur.qty = num; i++; continue; } // "חלב 2"
        pending = pending || {};
        pending.num = num;
        cur = null;
        i++;
        continue;
      }
      if (phraseLen < 2 && unit && (!weak || (pending && pending.num))) {
        pending = pending || {};
        pending.unit = unit;
        cur = null;
        i++;
        if (i < n && key(tokens[i]) === 'של') i++;
        continue;
      }
      if (phraseLen <= 1 && !pending && MODIFIERS[key(tok)] && attachModifier(cur, key(tok))) {
        cur.words.push(tok);
        i++;
        continue;
      }
      if (phraseLen >= 1) {
        var words = tokens.slice(i, i + phraseLen);
        var pk = key(words.join(' '));
        if (!pending && canAttach(cur, pk)) {
          cur.words = cur.words.concat(words);
        } else {
          startItem(words);
        }
        i += phraseLen;
        continue;
      }
      // unknown word: a modifier / brand of the current item, or a new item
      if (cur && !pending) cur.words.push(tok);
      else startItem([tok]);
      i++;
    }
    if (pending && items.length) {
      var last = items[items.length - 1];
      if (!last.qty) last.qty = qtyToString(pending);
    }
    return items.map(function (it) {
      return { name: tidyName(it.words.join(' ')), qty: it.qty || '' };
    }).filter(function (it) { return it.name; });
  }

  function tidyName(s) {
    s = clean(s).replace(/^[\s,.\-–]+|[\s,.\-–]+$/g, '');
    return s;
  }

  function parseItems(text) {
    var result = [];
    splitChunks(text).forEach(function (chunk) {
      var tokens = tokenize(chunk);
      var run = [];
      tokens.concat([null]).forEach(function (t) {
        if (t === null) {
          if (run.length) result = result.concat(segment(run));
          run = [];
        } else run.push(t);
      });
    });
    // merge duplicates inside one utterance
    var seen = Object.create(null);
    var out = [];
    result.forEach(function (it) {
      var k = key(it.name);
      if (!k || LEADING_FILLERS[k] || GLOBAL_FILLERS[k]) return;
      if (seen[k]) { if (it.qty) seen[k].qty = it.qty; return; }
      seen[k] = it;
      out.push(it);
    });
    return out;
  }

  // Main entry: returns {type:'add'|'bought'|'remove'|'newList', items:[...]}
  function parse(text) {
    var words = clean(text).replace(/[.!?]+$/, '').split(' ').filter(function (w) { return key(w); });
    var ck = words.map(key).join(' ');
    if (NEW_LIST_RE.test(ck)) return { type: 'newList', items: [] };
    for (var j = 0; j < COMMANDS.length; j++) {
      var m = COMMANDS[j].re.exec(ck + ' ');
      if (m) {
        var cut = m[0].trim().split(' ').length;
        var rest = words.slice(cut).join(' ').replace(/\s+(?:כנקנה|כנקנו|מהרשימה)$/, '');
        return { type: COMMANDS[j].type, items: parseItems(rest) };
      }
    }
    return { type: 'add', items: parseItems(words.join(' ')) };
  }

  var api = {
    CATEGORIES: CATEGORIES,
    parse: parse,
    parseItems: parseItems,
    guessCategory: guessCategory,
    learn: learn,
    key: key,
    clean: clean,
    dictionaryWords: function () { return Object.keys(known); }
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ShopParser = api;
})(typeof self !== 'undefined' ? self : this);
