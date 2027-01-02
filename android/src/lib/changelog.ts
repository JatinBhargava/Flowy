// copied from the website by scripts/strings.mjs (npm run strings): do not edit
/*
 * What changed, newest first, for the website's "What's new" and the app's (user, 24 Dec 2026: "add changelog in app and
 * site dropdown scrollable and collapsible"). The app copies this file (android/scripts/strings.mjs), so both say the
 * same. Each change in the three languages; `app`: the Panda version it came in.
 */
export type Where = "site" | "app" | "both"
export interface Change {
  day: string
  where: Where
  app?: string
  en: string
  hi: string
  hl: string
}

export const CHANGES: Change[] = [
  {
    day: "2027-01-02", where: "site",
    en: "Levels: the chart now zooms and moves like TradingView, and shows the pivot with R1, R2, S1 and S2, futures volume by price, green where price rose and red where it fell, whether buyers or sellers are in command, the strikes with the most open options, the orders waiting now and where different lines meet",
    hi: "Levels: चार्ट अब TradingView की तरह ज़ूम होता और खिसकता है, और पिवट के साथ R1, R2, S1, S2, भाव के हिसाब से फ़्यूचर का वॉल्यूम (चढ़ते भाव में हरा, गिरते में लाल), ख़रीदने या बेचने वालों में किसका दबदबा है, सबसे ज़्यादा खुले ऑप्शन वाली स्ट्राइक, अभी रुके ऑर्डर और अलग-अलग लाइनें कहाँ मिलती हैं, यह दिखाता है",
    hl: "Levels: chart ab TradingView ki tarah zoom hota aur khisakta hai, aur pivot ke saath R1, R2, S1, S2, price ke hisaab se futures volume (chadhte price mein hara, girte mein laal), buyers ya sellers mein kiska control hai, sabse zyada open options wali strikes, abhi ruke orders aur alag-alag lines kahan milti hain, yeh dikhata hai",
  },
  {
    day: "2027-01-02", where: "site",
    en: "Dr. Kungfu Panda trades breakouts of the 09:45 window on paper beside the 09:30 one, and shows what each strategy made, each on its own ₹2,00,000. The 09:30 stocks come from the live feed, so a breakout is traded from 09:30 itself. Its three old breakout trades were not real: they came from a plan of 24 December. That week was replayed on real prices, and its capital corrected",
    hi: "Dr. Kungfu Panda अब 09:30 के साथ 09:45 विंडो के ब्रेकआउट भी पेपर पर ट्रेड करता है, और हर रणनीति का नतीजा दिखाता है, हर एक अपने ₹2,00,000 पर। 09:30 के स्टॉक लाइव फ़ीड से आते हैं, इसलिए ब्रेकआउट 09:30 से ही ट्रेड होता है। इसके पुराने तीन ब्रेकआउट ट्रेड असली नहीं थे: वे 24 दिसंबर के प्लान से आए थे। वह हफ़्ता असली भाव पर दोहराया गया और पूँजी ठीक की गई",
    hl: "Dr. Kungfu Panda ab 09:30 ke saath 09:45 window ke breakouts bhi paper par trade karta hai, aur har strategy ka result dikhata hai, har ek apne ₹2,00,000 par. 09:30 ke stocks live feed se aate hain, isliye breakout 09:30 se hi trade hota hai. Iske purane teen breakout trades asli nahi the: woh 24 December ke plan se aaye the. Woh hafta real prices par replay hua aur capital theek kiya gaya",
  },
  {
    day: "2027-01-02", where: "both",
    en: "Dr. Kungfu Panda now trades RSI 60 stocks on paper, only those with a potential (entry to target) over ₹30, up to 3 a day. Breakouts keep their own 3. Both now trail the SL instead of selling at a target",
    hi: "Dr. Kungfu Panda अब पेपर पर RSI 60 के स्टॉक ट्रेड करता है, सिर्फ़ वे जिनका पोटेंशियल (एंट्री से टारगेट) ₹30 से ज़्यादा हो, दिन में 3 तक। ब्रेकआउट के अपने 3 बने रहते हैं। अब दोनों टारगेट पर बेचने की जगह SL ट्रेल करते हैं",
    hl: "Dr. Kungfu Panda ab paper par RSI 60 ke stocks trade karta hai, sirf woh jinka potential (entry se target) ₹30 se zyada ho, din mein 3 tak. Breakouts ke apne 3 bane rehte hain. Ab dono target par bechne ki jagah SL trail karte hain",
  },
  {
    day: "2027-01-02", where: "site",
    en: "Dr. Kungfu Panda's index agent now trades options on paper: 1 lot of a call or put about 1% in the money, bought and sold at Groww's live prices, with the result in rupees after charges. Each index starts again at ₹2,00,000, up to 3 trades a day; the trades before this stay under Days",
    hi: "Dr. Kungfu Panda का इंडेक्स एजेंट अब पेपर पर ऑप्शन ट्रेड करता है: क़रीब 1% इन-द-मनी कॉल या पुट का 1 लॉट, Groww के लाइव भाव पर ख़रीदा और बेचा, नतीजा चार्ज के बाद रुपये में। हर इंडेक्स फिर ₹2,00,000 से शुरू, दिन में 3 ट्रेड तक; पहले के ट्रेड दिनों में रखे हैं",
    hl: "Dr. Kungfu Panda ka index agent ab paper par options trade karta hai: kareeb 1% in-the-money call ya put ka 1 lot, Groww ke live prices par kharida aur becha, result charges ke baad rupees mein. Har index phir ₹2,00,000 se shuru, din mein 3 trades tak; pehle ke trades Days mein rakhe hain",
  },
  {
    day: "2027-01-02", where: "site",
    en: "Dr. Kungfu Panda's index agent: NIFTY 50 and BANK NIFTY are now two books, each with its own ₹2,00,000, trades and lessons. It reads the 1-hour and daily trend and the demand and supply zones at each signal and learns which to trust. It now trades only when three checks agree (first 30 minutes' range, ADX, futures volume) and the SL is at least 0.2% away. On paper",
    hi: "Dr. Kungfu Panda का इंडेक्स एजेंट: NIFTY 50 और BANK NIFTY अब दो अलग बुक हैं, दोनों के अपने ₹2,00,000, ट्रेड और सबक़। यह हर सिग्नल पर 1 घंटे और 1 दिन का ट्रेंड और डिमांड और सप्लाई ज़ोन देखता है, और सीखता है कि किस पर भरोसा करे। अब यह तभी ट्रेड लेता है जब तीनों जाँच साथ हों (पहले 30 मिनट की रेंज, ADX, फ़्यूचर वॉल्यूम) और SL कम से कम 0.2% दूर हो। पेपर पर",
    hl: "Dr. Kungfu Panda ka index agent: NIFTY 50 aur BANK NIFTY ab do alag books hain, dono ke apne ₹2,00,000, trades aur lessons. Yeh har signal par 1 ghante aur 1 din ka trend aur demand aur supply zones dekhta hai, aur seekhta hai ki kis par bharosa kare. Ab yeh tabhi trade leta hai jab teeno checks saath hon (pehle 30 minute ki range, ADX, futures volume) aur SL kam se kam 0.2% door ho. Paper par",
  },
  {
    day: "2027-01-01", where: "site",
    en: "Levels: a chart of NIFTY 50 and BANK NIFTY in 15-minute candles with the demand and supply zones drawn on it, for the last 5 or 15 days",
    hi: "लेवल: NIFTY 50 और BANK NIFTY का 15 मिनट की कैंडल वाला चार्ट, जिस पर डिमांड और सप्लाई ज़ोन बने हैं, पिछले 5 या 15 दिनों का",
    hl: "Levels: NIFTY 50 aur BANK NIFTY ka 15 minute candles wala chart, jis par demand aur supply zones bane hain, pichle 5 ya 15 dinon ka",
  },
  {
    day: "2027-01-01", where: "site",
    en: "Levels: the bid/ask ratio of the NIFTY and BANK NIFTY futures, now and through the day, and volume bars coloured by whether price rose or fell. They replace the delta, which Groww's live prices were too slow for. The ratio is not tested yet; each day is saved so it can be",
    hi: "लेवल: NIFTY और BANK NIFTY के फ़्यूचर का बिड/आस्क रेशियो, अभी का और दिन भर का, और वॉल्यूम के बार भाव बढ़ने या गिरने के रंग में। ये डेल्टा की जगह हैं, जिसके लिए Groww के लाइव भाव बहुत धीमे थे। रेशियो अभी परखा नहीं गया; हर दिन सेव होता है ताकि परखा जा सके",
    hl: "Levels: NIFTY aur BANK NIFTY ke futures ka bid/ask ratio, abhi ka aur din bhar ka, aur volume ke bars price badhne ya girne ke rang mein. Yeh delta ki jagah hain, jiske liye Groww ke live prices bahut slow the. Ratio abhi tested nahi hai; har din save hota hai taaki test ho sake",
  },
  {
    day: "2027-01-01", where: "site",
    en: "Levels: demand and supply zones for NIFTY 50 and BANK NIFTY, marked fresh, tested or broken. In our test price moved away from a zone about as often as from a random place, and the page says so",
    hi: "लेवल: NIFTY 50 और BANK NIFTY के डिमांड और सप्लाई ज़ोन, ताज़ा, परखे या टूटे के निशान के साथ। हमारी जाँच में भाव ज़ोन से लगभग उतनी ही बार लौटा जितनी किसी भी आम जगह से, और पेज यह साफ़ बताता है",
    hl: "Levels: NIFTY 50 aur BANK NIFTY ke demand aur supply zone, fresh, tested ya toote ke nishaan ke saath. Hamare test mein price zone se lagbhag utni hi baar lauta jitni kisi bhi random jagah se, aur page yeh saaf batata hai",
  },
  {
    day: "2026-12-31", where: "site",
    en: "Levels: a new box, Volume and delta, from the futures of NIFTY and BANK NIFTY: volume against the usual, open interest, and an estimate of buying less selling every 5 minutes. The delta is not tested yet; each day is saved so it can be",
    hi: "लेवल: नया बॉक्स, वॉल्यूम और डेल्टा, NIFTY और BANK NIFTY के फ़्यूचर से: आम दिनों के मुक़ाबले वॉल्यूम, ओपन इंटरेस्ट, और हर 5 मिनट की ख़रीद में से बिक्री घटाकर अनुमान। डेल्टा अभी परखा नहीं गया; हर दिन सेव होता है ताकि परखा जा सके",
    hl: "Levels: naya box, Volume aur delta, NIFTY aur BANK NIFTY ke futures se: usual ke muqable volume, open interest, aur har 5 minute ki kharid mein se bikri ghatakar anumaan. Delta abhi tested nahi hai; har din save hota hai taaki test ho sake",
  },
  {
    day: "2026-12-31", where: "site",
    en: "Levels: Fibonacci levels of the last day's move, for the day ahead and each of the last 7 days. In our test price turned back at them no more often than at a random price nearby. Menu: the four strategies are now under one button, Strategies, so the links no longer run under the wallet",
    hi: "लेवल: पिछले दिन की चाल के फिबोनाची लेवल, अगले दिन के लिए और पिछले 7 दिनों में हर दिन के लिए। हमारी जाँच में भाव इनसे उतनी ही बार लौटा जितनी पास के किसी भी भाव से। मेनू: चारों रणनीतियाँ अब एक बटन, रणनीतियाँ, में हैं, ताकि लिंक वॉलेट के नीचे न छिपें",
    hl: "Levels: pichle din ki move ke Fibonacci levels, agle din ke liye aur pichle 7 dinon mein har din ke liye. Hamare test mein price inse utni hi baar lauta jitni paas ke kisi bhi price se. Menu: charon strategies ab ek button, Strategies, mein hain, taaki links wallet ke neeche na chhupein",
  },
  {
    day: "2026-12-31", where: "site",
    en: "New page, Levels: how far NIFTY 50 and BANK NIFTY usually go in a day, the lines traders watch (pivot, CPR, highs and lows, averages) and how often each is reached, a list of what to check every day, a score of the last 10 days, and the levels of each of the last 7 days beside what happened. In our test price turned back at these lines no more often than at a random price, and the page says so.",
    hi: "नया पेज, लेवल: NIFTY 50 और BANK NIFTY दिन में आमतौर पर कितना चलते हैं, ट्रेडर कौन-सी लाइनें देखते हैं (पिवट, CPR, हाई और लो, औसत) और हर एक तक भाव कितनी बार पहुँचता है, हर दिन क्या देखें इसकी सूची, पिछले 10 दिनों का स्कोर, और पिछले 7 दिनों में हर दिन के लेवल और असल में क्या हुआ। हमारी जाँच में भाव इन लाइनों से उतनी ही बार लौटा जितनी किसी भी भाव से, और पेज यह साफ़ बताता है।",
    hl: "Naya page, Levels: NIFTY 50 aur BANK NIFTY din mein aam taur par kitna chalte hain, traders kaunsi lines dekhte hain (pivot, CPR, high aur low, averages) aur har ek tak price kitni baar pahunchta hai, har din kya dekhein iski list, pichle 10 dinon ka score, aur pichle 7 dinon mein har din ke levels aur asal mein kya hua. Hamare test mein price in lines se utni hi baar lauta jitni kisi bhi price se, aur page yeh saaf batata hai.",
  },
  {
    day: "2026-12-30", where: "both", app: "4.0.29",
    en: "Claude's analysis of index signals now also reads the biggest shares at the moment of the signal with their weight in the index, the option's Greeks, the open interest, and how FIIs hold index futures. The numbers are shown in the analysis. The FII figure is from the last finished day",
    hi: "इंडेक्स सिग्नल का Claude विश्लेषण अब सिग्नल के समय सबसे बड़े शेयर और इंडेक्स में उनका वज़न, ऑप्शन के ग्रीक्स, ओपन इंटरेस्ट और FII के इंडेक्स फ़्यूचर भी पढ़ता है। ये आँकड़े विश्लेषण में दिखते हैं। FII का आँकड़ा पिछले पूरे हुए दिन का है",
    hl: "Index signals ka Claude analysis ab signal ke time sabse bade shares aur index mein unka weight, option ke Greeks, open interest aur FII ke index futures bhi padhta hai. Yeh numbers analysis mein dikhte hain. FII ka number pichle poore hue din ka hai",
  },
  {
    day: "2026-12-30", where: "both", app: "4.0.28",
    en: "Claude's analysis of each new MACD + RSI signal on the Index page: a star beside the signal says whether the chart, the other timeframes, the big shares, the world's markets and the news agree with it, are mixed or are against it. Point at it, or tap it in the app, for the whole analysis. It comes up to a minute after the signal, can be wrong, and does not change the signal",
    hi: "इंडेक्स पेज पर हर नए MACD + RSI सिग्नल का Claude से विश्लेषण: सिग्नल के पास का तारा बताता है कि चार्ट, दूसरे टाइमफ़्रेम, बड़े शेयर, दुनिया के बाज़ार और ख़बरें उससे सहमत हैं, मिली-जुली हैं या ख़िलाफ़ हैं। पूरा विश्लेषण देखने के लिए उस पर माउस ले जाएँ, या ऐप में टैप करें। यह सिग्नल के एक मिनट के अंदर आता है, ग़लत हो सकता है, और सिग्नल को नहीं बदलता",
    hl: "Index page par har naye MACD + RSI signal ka Claude se analysis: signal ke paas ka star batata hai ki chart, doosre timeframes, bade shares, duniya ke markets aur news usse sehmat hain, mile-jule hain ya khilaaf hain. Poora analysis dekhne ke liye us par mouse le jaayein, ya app mein tap karein. Yeh signal ke ek minute ke andar aata hai, galat ho sakta hai, aur signal ko nahi badalta",
  },
  {
    day: "2026-12-30", where: "both", app: "4.0.25",
    en: "Claude's view in Global markets: up, down or sideways for the next session of NIFTY and BANK NIFTY, with the support, the resistance and the strike if one breaks. Made at about 19:45 and again at about 08:50, and scored after every close. It can be wrong, and the strikes are not tested",
    hi: "ग्लोबल बाज़ार में Claude की राय: NIFTY और BANK NIFTY के अगले सत्र के लिए ऊपर, नीचे या एक दायरे में, साथ में सपोर्ट, रेज़िस्टेंस और टूटने पर कौन-सा स्ट्राइक। लगभग 19:45 पर और फिर लगभग 08:50 पर बनती है, और हर दिन बंद होने के बाद जाँची जाती है। यह गलत हो सकती है, और स्ट्राइक जाँचे हुए नहीं हैं",
    hl: "Global markets mein Claude ki raay: NIFTY aur BANK NIFTY ke agle session ke liye upar, neeche ya sideways, saath mein support, resistance aur tootne par kaunsa strike. Lagbhag 19:45 par aur phir lagbhag 08:50 par banti hai, aur har close ke baad check hoti hai. Yeh galat ho sakti hai, aur strikes tested nahi hain",
  },
  {
    day: "2026-12-30", where: "both", app: "4.0.24",
    en: "Global markets: GIFT Nifty (the old SGX Nifty of Singapore), India VIX, what FIIs and DIIs bought or sold, and the US, Asian and European markets with crude, gold and the dollar. On the website it is the Global page; in the app, open it from Home. Information only",
    hi: "ग्लोबल बाज़ार: GIFT Nifty (सिंगापुर का पुराना SGX Nifty), India VIX, FII और DII ने कितना खरीदा या बेचा, और अमेरिका, एशिया और यूरोप के बाज़ार, साथ में कच्चा तेल, सोना और डॉलर। वेबसाइट पर यह ग्लोबल पेज है; ऐप में होम से खोलें। सिर्फ़ जानकारी के लिए",
    hl: "Global markets: GIFT Nifty (Singapore ka purana SGX Nifty), India VIX, FII aur DII ne kitna kharida ya becha, aur US, Asia aur Europe ke markets, saath mein crude, gold aur dollar. Website par yeh Global page hai; app mein Home se kholein. Sirf jaankari ke liye",
  },
  {
    day: "2026-12-30", where: "app", app: "4.0.23",
    en: "Option planner in the app: open Index and tap Planner, or tap an option in a signal. Drag the SL and target and see how many lots keep the loss inside 1% or 2% of your trading money. The premium is live in market hours. It only calculates, no order is placed",
    hi: "ऐप में ऑप्शन प्लानर: इंडेक्स खोलकर प्लानर पर टैप करें, या सिग्नल में ऑप्शन पर। SL और टारगेट खींचें और देखें कि कितने लॉट में नुकसान आपके ट्रेडिंग के पैसे के 1% या 2% के भीतर रहता है। बाज़ार के समय प्रीमियम लाइव रहता है। यह सिर्फ़ हिसाब करता है, कोई ऑर्डर नहीं लगता",
    hl: "App mein option planner: Index kholkar Planner par tap karein, ya signal mein option par. SL aur target drag karein aur dekhein ki kitne lots mein loss aapke trading ke paise ke 1% ya 2% ke andar rehta hai. Market hours mein premium live rehta hai. Yeh sirf hisaab karta hai, koi order nahi lagta",
  },
  {
    day: "2026-12-30", where: "site",
    en: "Option planner: drag the SL and target of a NIFTY or BANK NIFTY option and see how many lots keep the loss inside 1% or 2% of your trading money. The premium is live in market hours and everything recalculates with it. Press Plan beside an option in the index signals to open it filled in. It only calculates, no order is placed",
    hi: "ऑप्शन प्लानर: NIFTY या BANK NIFTY ऑप्शन का SL और टारगेट खींचें और देखें कि कितने लॉट में नुकसान आपके ट्रेडिंग के पैसे के 1% या 2% के भीतर रहता है। बाज़ार के समय प्रीमियम लाइव रहता है और सब कुछ उसी से दोबारा गिना जाता है। इंडेक्स सिग्नल में ऑप्शन के पास प्लान दबाएँ तो यह भरा हुआ खुलता है। यह सिर्फ़ हिसाब करता है, कोई ऑर्डर नहीं लगता",
    hl: "Option planner: NIFTY ya BANK NIFTY option ka SL aur target drag karein aur dekhein ki kitne lots mein loss aapke trading ke paise ke 1% ya 2% ke andar rehta hai. Market hours mein premium live rehta hai aur sab kuch usi se dobara gina jaata hai. Index signals mein option ke paas Plan dabayein to yeh bhara hua khulta hai. Yeh sirf hisaab karta hai, koi order nahi lagta",
  },
  {
    day: "2026-12-29", where: "both", app: "4.0.22",
    en: "Waiting, Confirmed and Cancelled now on every index rule, not only EMA + RSI. MACD + RSI is confirmed once MACD is 0.05 × ATR from its signal line, RSI limits once RSI is 2 points from its line, and RSI limits with MACD on once MACD agrees. Entry, SL and target count from the candle that confirms, and notifications come only then. In 2020–26 fewer signals flipped soon after, but the average result stayed about the same",
    hi: "इंतज़ार, पक्का और रद्द अब हर इंडेक्स नियम पर, सिर्फ़ EMA + RSI पर नहीं। MACD + RSI तब पक्का होता है जब MACD अपनी सिग्नल लाइन से 0.05 × ATR दूर हो, RSI सीमाएँ तब जब RSI अपनी लाइन से 2 अंक दूर हो, और MACD चालू हो तो जब MACD भी साथ हो। एंट्री, SL और टारगेट पक्का करने वाली कैंडल से गिने जाते हैं, और सूचना तभी आती है। 2020–26 में जल्दी पलटने वाले सिग्नल घटे, पर औसत नतीजा लगभग वही रहा",
    hl: "Waiting, Confirmed aur Cancelled ab har index rule par, sirf EMA + RSI par nahi. MACD + RSI tab confirm hota hai jab MACD apni signal line se 0.05 × ATR door ho, RSI limits tab jab RSI apni line se 2 point door ho, aur MACD on ho to jab MACD bhi saath ho. Entry, SL aur target confirm karne wali candle se gine jaate hain, aur notification tabhi aata hai. 2020–26 mein jaldi palatne wale signals ghate, par average result lagbhag wahi raha",
  },
  {
    day: "2026-12-29", where: "both", app: "4.0.21",
    en: "MACD + RSI signals on NIFTY 50 and BANK NIFTY, on every timeframe: a buy when MACD 9/21/9 and RSI both cross up, a sell when both cross down. Choose it at the top of Index in the app, or on Index EMA on the website. Its notifications are off until you turn them on. The 2020–26 test showed no reliable profit",
    hi: "NIFTY 50 और BANK NIFTY पर MACD + RSI सिग्नल, हर टाइमफ़्रेम पर: MACD 9/21/9 और RSI दोनों ऊपर क्रॉस करें तो खरीद, दोनों नीचे तो बिक्री। ऐप में इंडेक्स के ऊपर से चुनें, वेबसाइट पर इंडेक्स EMA पर। इसकी सूचनाएँ तब तक बंद हैं जब तक आप चालू न करें। 2020–26 की जाँच में भरोसेमंद मुनाफ़ा नहीं दिखा",
    hl: "NIFTY 50 aur BANK NIFTY par MACD + RSI signals, har timeframe par: MACD 9/21/9 aur RSI dono upar cross karein to buy, dono neeche to sell. App mein Index ke upar se chunein, website par Index EMA par. Iski notifications tab tak off hain jab tak aap on na karein. 2020–26 ke test mein bharosemand munafa nahi dikha",
  },
  {
    day: "2026-12-28", where: "both", app: "4.0.20",
    en: "Trend lines on the RSI of the index charts, off until you turn them on. A falling line joins the last two lower highs, a rising line the last two higher lows, and a triangle marks where the RSI broke one. Only to look at: they change no signal",
    hi: "इंडेक्स चार्ट के RSI पर ट्रेंड लाइन, जब तक आप चालू न करें तब तक बंद। गिरती लाइन पिछले दो घटते शिखर जोड़ती है, चढ़ती लाइन पिछले दो बढ़ते निचले बिंदु, और तिकोना दिखाता है कि RSI ने लाइन कहाँ तोड़ी। सिर्फ़ देखने के लिए: इनसे कोई सिग्नल नहीं बदलता",
    hl: "Index charts ke RSI par trend lines, jab tak aap on na karein tab tak off. Girti line pichle do ghatte highs ko jodti hai, chadhti line pichle do badhte lows ko, aur triangle dikhata hai ki RSI ne line kahan todi. Sirf dekhne ke liye: inse koi signal nahi badalta",
  },
  {
    day: "2026-12-28", where: "both", app: "4.0.19",
    en: "MACD 9/21/9 as a switch beside your RSI limits on the indexes, off until you turn it on. A signal then comes only once MACD agrees with the RSI, and the chart shows MACD too. In the 2020–26 test it did no better than RSI alone",
    hi: "इंडेक्स पर आपकी RSI सीमाओं के साथ MACD 9/21/9 का स्विच, जब तक आप चालू न करें तब तक बंद। चालू हो तो सिग्नल तभी आता है जब MACD भी RSI के साथ हो, और चार्ट पर MACD भी दिखता है। 2020–26 की जाँच में यह सिर्फ़ RSI से बेहतर नहीं रहा",
    hl: "Index par aapki RSI limits ke saath MACD 9/21/9 ka switch, jab tak aap on na karein tab tak off. On ho to signal tabhi aata hai jab MACD bhi RSI ke saath ho, aur chart par MACD bhi dikhta hai. 2020–26 ke test mein yeh sirf RSI se behtar nahi raha",
  },
  {
    day: "2026-12-28", where: "both", app: "4.0.18",
    en: "EMA + RSI signals on the indexes no longer need both crosses within 3 candles. They can be any distance apart while both still hold, with one signal at most for each EMA cross. Expect about twice as many signals; past results stay about the same",
    hi: "इंडेक्स के EMA + RSI सिग्नल में अब दोनों क्रॉस 3 कैंडल के भीतर होना ज़रूरी नहीं। जब तक दोनों बने रहें, बीच में कितनी भी कैंडल हो सकती हैं, और हर EMA क्रॉस पर ज़्यादा से ज़्यादा एक सिग्नल। सिग्नल क़रीब दोगुने आएँगे; पुराने नतीजे लगभग वही हैं",
    hl: "Index ke EMA + RSI signals mein ab dono cross 3 candles ke andar hona zaroori nahi. Jab tak dono bane rahein, beech mein kitni bhi candles ho sakti hain, aur har EMA cross par zyada se zyada ek signal. Signals kareeb dugne aayenge; purane results lagbhag wahi hain",
  },
  {
    day: "2026-12-28", where: "both", app: "4.0.17",
    en: "NIFTY 50 and BANK NIFTY signals on 4-hour and 1-day candles too, for RSI limits and EMA + RSI. They are rare and run for days or weeks: no 15:15 exit, a signal stays open until its target or SL. In the app you can turn on their notifications with the bell on Index",
    hi: "NIFTY 50 और BANK NIFTY के सिग्नल अब 4 घंटे और 1 दिन की कैंडल पर भी, RSI लिमिट और EMA + RSI दोनों के लिए। ये कम आते हैं और दिनों या हफ़्तों तक चलते हैं: 15:15 पर बाहर नहीं, सिग्नल टारगेट या SL तक खुला रहता है। ऐप में इनकी सूचना इंडेक्स पर घंटी से चालू करें",
    hl: "NIFTY 50 aur BANK NIFTY ke signals ab 4 ghante aur 1 din ki candles par bhi, RSI limits aur EMA + RSI dono ke liye. Ye kam aate hain aur dinon ya hafton tak chalte hain: 15:15 par exit nahi, signal target ya SL tak open rehta hai. App mein inki notification Index par bell se on karein",
  },
  {
    day: "2026-12-27", where: "both", app: "4.0.16",
    en: "EMA + RSI signals on the indexes are Waiting, Confirmed or Cancelled again, with half the gap between the EMAs (0.05 × ATR). Entry, SL and target count from the candle that confirmed it. New in the app: a notification when one is confirmed; turn it on with the bell on Index",
    hi: "इंडेक्स के EMA + RSI सिग्नल फिर से इंतज़ार, पक्का या रद्द दिखते हैं, अब EMA के आधे अंतर (0.05 × ATR) के साथ। एंट्री, SL और टारगेट पक्का करने वाली कैंडल से गिने जाते हैं। ऐप में नया: सिग्नल पक्का होने पर सूचना; इंडेक्स पर घंटी से चालू करें",
    hl: "Index ke EMA + RSI signals phir se Waiting, Confirmed ya Cancelled dikhte hain, ab EMA ke aadhe gap (0.05 × ATR) ke saath. Entry, SL aur target confirm karne wali candle se gine jaate hain. App mein naya: signal confirm hone par notification; Index par bell se on karein",
  },
  {
    day: "2026-12-27", where: "both", app: "4.0.15",
    en: "EMA + RSI signals on the indexes show at once again, with entry, SL and target. How far apart the two EMAs are is now only a note on the signal; it no longer delays or cancels it",
    hi: "इंडेक्स के EMA + RSI सिग्नल फिर से तुरंत दिखते हैं, एंट्री, SL और टारगेट के साथ। दोनों EMA में कितना अंतर है, यह अब सिग्नल पर सिर्फ़ एक नोट है; इससे सिग्नल रुकता या रद्द नहीं होता",
    hl: "Index ke EMA + RSI signals phir se turant dikhte hain, entry, SL aur target ke saath. Dono EMA mein kitna gap hai, ye ab signal par sirf ek note hai; isse signal rukta ya cancel nahi hota",
  },
  {
    day: "2026-12-27", where: "both", app: "4.0.14",
    en: "EMA + RSI signals on the indexes now wait until the two EMAs are clearly apart: Waiting, then Confirmed or Cancelled. Entry, SL and target count from the candle that confirmed it. Fewer false signals; still information only",
    hi: "इंडेक्स के EMA + RSI सिग्नल अब दोनों EMA में साफ़ अंतर आने तक रुकते हैं: इंतज़ार, फिर पक्का या रद्द। एंट्री, SL और टारगेट उसी कैंडल से गिने जाते हैं जिसने पक्का किया। झूठे सिग्नल कम; फिर भी सिर्फ़ जानकारी के लिए",
    hl: "Index ke EMA + RSI signals ab dono EMA mein saaf gap aane tak rukte hain: Waiting, phir Confirmed ya Cancelled. Entry, SL aur target usi candle se gine jaate hain jisne confirm kiya. False signals kam; phir bhi sirf jaankari ke liye",
  },
  {
    day: "2026-12-27", where: "app", app: "4.0.13",
    en: "Index signals show in light green how close the price came to the target, with the best price and % of the way",
    hi: "इंडेक्स के सिग्नल में हल्के हरे रंग से दिखता है कि भाव टारगेट के कितने पास पहुँचा, सबसे अच्छे भाव और % के साथ",
    hl: "Index ke signals mein halke hare rang se dikhta hai ki price target ke kitne paas pahuncha, best price aur % ke saath",
  },
  {
    day: "2026-12-27", where: "both", app: "4.0.12",
    en: "Index signals show their candle, like 11:10–11:15, so they match the times on your chart. Before, only the closing time was shown. The signals are the same",
    hi: "इंडेक्स के सिग्नल अब अपनी कैंडल दिखाते हैं, जैसे 11:10–11:15, ताकि समय आपके चार्ट से मिले। पहले सिर्फ़ बंद होने का समय दिखता था। सिग्नल वही हैं",
    hl: "Index ke signals ab apni candle dikhate hain, jaise 11:10–11:15, taaki time aapke chart se mile. Pehle sirf close hone ka time dikhta tha. Signals wahi hain",
  },
  {
    day: "2026-12-25", where: "app", app: "4.0.11",
    en: "Index has a dropdown to switch between two kinds of signals: RSI limits, and the new EMA + RSI (EMA 9 crossing EMA 21 with RSI crossing its line). The chart draws both EMAs, and Last signals says how many reached the target or the SL",
    hi: "इंडेक्स में ड्रॉपडाउन से दो तरह के सिग्नल के बीच बदलें: RSI लिमिट, और नया EMA + RSI (EMA 9 का EMA 21 को और RSI का अपनी लाइन को क्रॉस करना)। चार्ट पर दोनों EMA दिखते हैं, और पिछले सिग्नल में दिखता है कि कितने टारगेट या SL तक पहुँचे",
    hl: "Index mein dropdown se do tarah ke signals ke beech switch karein: RSI limits, aur naya EMA + RSI (EMA 9 ka EMA 21 ko aur RSI ka apni line ko cross karna). Chart par dono EMA dikhte hain, aur Last signals mein dikhta hai ki kitne target ya SL tak pahunche",
  },
  {
    day: "2026-12-25", where: "site",
    en: "New page, Index EMA: buy and sell signals on NIFTY 50 and BANK NIFTY when EMA 9 crosses EMA 21 and RSI crosses its SMA the same way, on 5, 15 and 30-minute candles",
    hi: "नया पेज, इंडेक्स EMA: NIFTY 50 और BANK NIFTY पर खरीद और बिक्री के सिग्नल, जब EMA 9, EMA 21 को और RSI अपने SMA को एक ही दिशा में क्रॉस करे, 5, 15 और 30 मिनट की कैंडल पर",
    hl: "Naya page, Index EMA: NIFTY 50 aur BANK NIFTY par buy aur sell signals, jab EMA 9, EMA 21 ko aur RSI apne SMA ko ek hi direction mein cross kare, 5, 15 aur 30 minute ki candles par",
  },
  {
    day: "2026-12-25", where: "app", app: "4.0.10",
    en: "Momentum's history with a Potential filter shows on each card the signals that match, each with its entry, target and gap in ₹; in a stock's details every signal of the day has its gap",
    hi: "मोमेंटम की हिस्ट्री में संभावित लाभ का फ़िल्टर लगाने पर हर कार्ड पर मेल खाने वाले सिग्नल दिखते हैं, हर एक की एंट्री, टारगेट और ₹ में अंतर के साथ; शेयर की जानकारी में दिन के हर सिग्नल का अंतर",
    hl: "Momentum ki history mein potential filter lagane par har card par match hone wale signal dikhte hain, har ek ki entry, target aur ₹ mein gap ke saath; stock ki details mein din ke har signal ka gap",
  },
  {
    day: "2026-12-25", where: "app", app: "4.0.9",
    en: "Momentum's history has the Potential filter: only signals whose gap from entry to target was at least that much, and the targets and SLs count only those",
    hi: "मोमेंटम की हिस्ट्री में संभावित लाभ का फ़िल्टर: सिर्फ़ वे सिग्नल जिनमें एंट्री से टारगेट का अंतर कम से कम उतना था, और टारगेट व SL की गिनती भी उन्हीं की",
    hl: "Momentum ki history mein potential filter: sirf woh signals jinmein entry se target ka gap kam se kam utna tha, aur targets aur SLs ki ginti bhi unhi ki",
  },
  {
    day: "2026-12-24", where: "both", app: "4.0.4",
    en: "Momentum's All shows the whole shortlist, with no filter, in pages (20 on the website)",
    hi: "मोमेंटम में 'सभी' पूरी शॉर्टलिस्ट दिखाता है, बिना फ़िल्टर, पन्नों में (वेबसाइट पर 20)",
    hl: "Momentum mein All poori shortlist dikhata hai, bina filter, pages mein (website par 20)",
  },
  {
    day: "2026-12-24", where: "both", app: "4.0.3",
    en: "A cleaner look for the clean-up, the event log, What's new and the index option line; on phones each row stacks instead of squeezing",
    hi: "क्लीन-अप, इवेंट लॉग, नया क्या है और इंडेक्स ऑप्शन लाइन का साफ़ रूप; फ़ोन पर हर पंक्ति दबने की जगह नीचे-नीचे",
    hl: "Clean-up, event log, naya kya hai aur index option line ka saaf look; phone par har row dabne ki jagah neeche-neeche",
  },
  {
    day: "2026-12-24", where: "both", app: "4.0.2",
    en: "Index signals name the option to buy: a call on a buy, a put on a sell, at the money, the nearest expiry, with its lot and premium; in the alert too",
    hi: "इंडेक्स सिग्नल बताते हैं कौन सा ऑप्शन खरीदें: खरीद पर कॉल, बिक्री पर पुट, एट द मनी, सबसे पास की एक्सपायरी, लॉट और प्रीमियम के साथ; अलर्ट में भी",
    hl: "Index signals batate hain kaunsa option kharidein: buy par call, sell par put, at the money, sabse paas ki expiry, lot aur premium ke saath; alert mein bhi",
  },
  {
    day: "2026-12-24", where: "both", app: "4.0.2",
    en: "What's new is grouped by day, then by version",
    hi: "नया क्या है अब दिन, फिर वर्ज़न के हिसाब से",
    hl: "Naya kya hai ab din, phir version ke hisaab se",
  },
  {
    day: "2026-12-24", where: "both", app: "4.0.1",
    en: "Event log for the owner: every event on the server, who handled it and who gave up, next to the data clean-up",
    hi: "मालिक के लिए इवेंट लॉग: सर्वर का हर इवेंट, किसने सँभाला और कौन हार गया, डेटा की सफ़ाई के साथ",
    hl: "Owner ke liye event log: server ka har event, kisne sambhala aur kaun haar gaya, data ki safai ke saath",
  },
  {
    day: "2026-12-24", where: "both", app: "4.0.0",
    en: "Event-driven: boards are built the moment a 5-minute candle closes, breakouts are caught on the tick, and a saved board reaches your screen at once",
    hi: "इवेंट से चलने वाला: 5 मिनट की कैंडल बंद होते ही बोर्ड बनते हैं, ब्रेकआउट उसी पल पकड़े जाते हैं, और सेव हुआ बोर्ड तुरंत आपकी स्क्रीन पर",
    hl: "Event-driven: 5 min candle band hote hi boards bante hain, breakouts usi pal pakde jaate hain, aur save hua board turant aapki screen par",
  },
  {
    day: "2026-12-24", where: "both", app: "4.0.0",
    en: "Data clean-up for the owner: how long each kind of data is kept, a preview, and Run now",
    hi: "मालिक के लिए डेटा की सफ़ाई: हर तरह का डेटा कितने दिन रहे, पहले देखें, और अभी चलाएँ",
    hl: "Owner ke liye data ki safai: har tarah ka data kitne din rahe, preview, aur Run now",
  },
  {
    day: "2026-12-24", where: "site",
    en: "The paper books are switched off: the Watchlist and Lab pages and the RSI 60 record book",
    hi: "पेपर बुक बंद: वॉचलिस्ट और लैब पेज और RSI 60 की रिकॉर्ड बुक",
    hl: "Paper books band: Watchlist aur Lab pages aur RSI 60 ki record book",
  },
  {
    day: "2026-12-24", where: "app", app: "3.8.24",
    en: "Faster and lighter: hidden tabs no longer redraw with every price, and boards download only when the server has a new one (about a third less data)",
    hi: "तेज़ और हल्का: छिपे टैब हर भाव पर फिर से नहीं बनते, और बोर्ड तभी डाउनलोड होते हैं जब सर्वर पर नया हो (लगभग एक-तिहाई कम डेटा)",
    hl: "Tez aur halka: chhupe tabs har bhaav par phir se nahi bante, aur boards tabhi download hote hain jab server par naya ho (lagbhag ek-tihai kam data)",
  },
  {
    day: "2026-12-24", where: "both", app: "3.8.21",
    en: "Live prices from Groww's streaming feed on Breakouts, Momentum and Index, every 2 seconds instead of 20; Momentum signals seconds after each 5-minute candle",
    hi: "ब्रेकआउट, मोमेंटम और इंडेक्स पर Groww की स्ट्रीमिंग फ़ीड से लाइव भाव, 20 की जगह हर 2 सेकंड; मोमेंटम सिग्नल हर 5 मिनट की कैंडल के कुछ सेकंड बाद",
    hl: "Breakouts, Momentum aur Index par Groww ki streaming feed se live bhaav, 20 ki jagah har 2 second; Momentum signals har 5 min candle ke kuch second baad",
  },
  {
    day: "2026-12-24", where: "app", app: "3.8.20",
    en: "Momentum: the last tab, with a history mark, has every stock that gave a signal today, sorted by targets, by SLs or by name, with how many reached a target and how many hit an SL",
    hi: "मोमेंटम: आख़िरी टैब, हिस्ट्री निशान वाला, आज सिग्नल देने वाला हर स्टॉक, टारगेट, SL या नाम से क्रम में, कितने टारगेट तक पहुँचे और कितनों का SL लगा",
    hl: "Momentum: aakhri tab, history nishaan wala, aaj signal dene wala har stock, target, SL ya naam se sort, kitne target tak pahunche aur kitno ka SL laga",
  },
  {
    day: "2026-12-24", where: "both", app: "3.8.17",
    en: "Closest to target as a bar: the best price, how far toward the target, and the flag with %",
    hi: "टारगेट के सबसे पास अब बार में: सबसे अच्छा भाव, टारगेट की ओर कितना, और % के साथ झंडा",
    hl: "Target ke sabse paas ab bar mein: best bhaav, target ki taraf kitna, aur % ke saath flag",
  },
  {
    day: "2026-12-24", where: "app", app: "3.8.16",
    en: "Home: your Groww day after charges (brokerage, STT, exchange, stamp, SEBI, GST), with the charges of each position",
    hi: "होम: आपका Groww दिन चार्ज के बाद (ब्रोकरेज, STT, एक्सचेंज, स्टांप, SEBI, GST), हर पोज़िशन के चार्ज के साथ",
    hl: "Home: aapka Groww din charges ke baad (brokerage, STT, exchange, stamp, SEBI, GST), har position ke charges ke saath",
  },
  {
    day: "2026-12-24", where: "both", app: "3.8.16",
    en: "Every signal of the day shows the closest it came to its target: the highest price on the way and how much of the way that was",
    hi: "दिन का हर सिग्नल दिखाता है कि वह टारगेट के कितने पास पहुँचा: रास्ते का सबसे ऊँचा भाव और वह रास्ते का कितना हिस्सा था",
    hl: "Din ka har signal dikhata hai ki woh target ke kitne paas pahuncha: raaste ka sabse ooncha bhaav aur woh raaste ka kitna hissa tha",
  },
  {
    day: "2026-12-24", where: "both", app: "3.8.16",
    en: "What's new: this list, in the website's header and in the app's Account",
    hi: "नया क्या है: यही सूची, वेबसाइट के ऊपर और ऐप के अकाउंट में",
    hl: "Naya kya hai: yahi list, website ke upar aur app ke Account mein",
  },
  {
    day: "2026-12-24", where: "app", app: "3.8.15",
    en: "Momentum: ✓ targets and ✗ SLs of today beside each stock; a tap shows the last signals with their result and %",
    hi: "मोमेंटम: हर स्टॉक के पास आज के ✓ टारगेट और ✗ SL; टैप करने पर पिछले सिग्नल, नतीजे और % के साथ",
    hl: "Momentum: har stock ke paas aaj ke ✓ target aur ✗ SL; tap karne par pichhle signals, result aur % ke saath",
  },
  {
    day: "2026-12-24", where: "app", app: "3.8.14",
    en: "Index: the first tap on 15 min works",
    hi: "इंडेक्स: 15 मिनट पर पहला टैप अब काम करता है",
    hl: "Index: 15 min par pehla tap ab kaam karta hai",
  },
  {
    day: "2026-12-24", where: "app", app: "3.8.13",
    en: "Home: your whole Groww day with live P/L, F&O included, also what you placed in the Groww app",
    hi: "होम: आपका पूरा Groww दिन लाइव P/L के साथ, F&O भी, वह भी जो आपने Groww ऐप में लगाया",
    hl: "Home: aapka poora Groww din live P/L ke saath, F&O bhi, woh bhi jo aapne Groww app mein lagaya",
  },
  {
    day: "2026-12-24", where: "app", app: "3.8.12",
    en: "Home: the orders card stays, with “No orders yet today” until the first order",
    hi: "होम: ऑर्डर कार्ड बना रहता है, पहले ऑर्डर तक “आज अभी कोई ऑर्डर नहीं”",
    hl: "Home: orders card bana rehta hai, pehle order tak “Aaj abhi koi order nahi”",
  },
  {
    day: "2026-12-24", where: "both", app: "3.8.11",
    en: "Breakouts: “Can enter” is any stock out of its range now by at most 1%, either side, even after an earlier stop; a new “Past 1%”; no new entries from 15:00",
    hi: "ब्रेकआउट: “अभी ले सकते हैं” में हर वह स्टॉक जो अभी रेंज से 1% तक बाहर है, किसी भी तरफ़, पहले स्टॉप लगा हो तब भी; नई “1% से आगे” सूची; 15:00 के बाद नई एंट्री नहीं",
    hl: "Breakouts: “Abhi le sakte hain” mein har woh stock jo abhi range se 1% tak bahar hai, kisi bhi taraf, pehle stop laga ho tab bhi; nayi “1% se aage” list; 15:00 ke baad nayi entry nahi",
  },
  {
    day: "2026-12-24", where: "both", app: "3.8.9",
    en: "Breakouts by time: every breakout of the day, newest first, with “Now” on top; a stock breaking out now is on its real side",
    hi: "समय से ब्रेकआउट: दिन का हर ब्रेकआउट, नया पहले, ऊपर “अभी”; अभी टूट रहा स्टॉक अपनी असली तरफ़ पर",
    hl: "Time se breakouts: din ka har breakout, naya pehle, upar “Abhi”; abhi toot raha stock apni asli taraf par",
  },
  {
    day: "2026-12-24", where: "app", app: "3.8.8",
    en: "Notifications for breakouts: a bell on Breakouts, off until you turn it on",
    hi: "ब्रेकआउट की सूचनाएँ: ब्रेकआउट पर घंटी, जब तक आप चालू न करें तब तक बंद",
    hl: "Breakouts ki notifications: Breakouts par ghanti, jab tak aap on na karein tab tak band",
  },
  {
    day: "2026-12-24", where: "app", app: "3.8.7",
    en: "Small updates arrive while the app is open; nothing restarts without a tap",
    hi: "छोटे अपडेट ऐप खुले रहते आ जाते हैं; बिना टैप के कुछ रीस्टार्ट नहीं होता",
    hl: "Chhote updates app khule rehte aa jaate hain; bina tap ke kuch restart nahi hota",
  },
  {
    day: "2026-12-24", where: "both", app: "3.8.5",
    en: "Breakouts: six filters, 7 stocks a page, targets in % (T1 is 1% from the breakout)",
    hi: "ब्रेकआउट: छह फ़िल्टर, एक पेज पर 7 स्टॉक, टारगेट % में (T1 ब्रेकआउट से 1%)",
    hl: "Breakouts: chhe filters, ek page par 7 stocks, target % mein (T1 breakout se 1%)",
  },
  {
    day: "2026-12-23", where: "both", app: "3.6.0",
    en: "Phone notifications for Momentum and Index signals, each off until you turn it on",
    hi: "मोमेंटम और इंडेक्स सिग्नल की फ़ोन सूचनाएँ, हर एक तब तक बंद जब तक आप चालू न करें",
    hl: "Momentum aur Index signals ki phone notifications, har ek tab tak band jab tak aap on na karein",
  },
  {
    day: "2026-12-23", where: "both", app: "3.3.0",
    en: "Index: NIFTY 50 and BANK NIFTY RSI signals on 5, 15 and 30 minutes, with your own lower and upper limits",
    hi: "इंडेक्स: NIFTY 50 और BANK NIFTY के RSI सिग्नल 5, 15 और 30 मिनट पर, आपकी अपनी निचली और ऊपरी सीमा के साथ",
    hl: "Index: NIFTY 50 aur BANK NIFTY ke RSI signals 5, 15 aur 30 min par, aapki apni lower aur upper limit ke saath",
  },
  {
    day: "2026-12-23", where: "both", app: "3.2.0",
    en: "News: market headlines every 10 minutes and a short brief at 08:40 and 16:05",
    hi: "ख़बरें: हर 10 मिनट में बाज़ार की सुर्ख़ियाँ और 08:40 व 16:05 पर छोटा सार",
    hl: "News: har 10 minute mein market headlines aur 08:40 va 16:05 par chhota brief",
  },
  {
    day: "2026-12-23", where: "app", app: "1.0.0",
    en: "Panda, the app for Android: Momentum, Breakouts, Index, News and your orders",
    hi: "Panda, Android ऐप: मोमेंटम, ब्रेकआउट, इंडेक्स, ख़बरें और आपके ऑर्डर",
    hl: "Panda, Android app: Momentum, Breakouts, Index, News aur aapke orders",
  },
  {
    day: "2026-12-23", where: "site",
    en: "RSI 60 page revamped: signals first, My bucket, tomorrow's picks, R1/R2/S1/S2 and weekly levels, today's results for each stock",
    hi: "RSI 60 पेज नया: पहले सिग्नल, माय बकेट, कल की पसंद, R1/R2/S1/S2 और साप्ताहिक लेवल, हर स्टॉक के आज के नतीजे",
    hl: "RSI 60 page naya: pehle signals, My bucket, kal ke picks, R1/R2/S1/S2 aur weekly levels, har stock ke aaj ke results",
  },
  {
    day: "2026-12-23", where: "site",
    en: "ORB page revamped, with Claude's picks as a paper portfolio on the 09:30 or the 09:45 range",
    hi: "ORB पेज नया, Claude की पसंद पेपर पोर्टफ़ोलियो के रूप में, 09:30 या 09:45 रेंज पर",
    hl: "ORB page naya, Claude ke picks paper portfolio ke roop mein, 09:30 ya 09:45 range par",
  },
  {
    day: "2026-12-22", where: "site",
    en: "RSI 60 board: a 5-minute RSI > 50 setting, the RSI trend of the last hour, and a record book with the 1R rule",
    hi: "RSI 60 बोर्ड: 5 मिनट RSI > 50 की सेटिंग, पिछले घंटे का RSI रुझान, और 1R नियम वाली रिकॉर्ड बुक",
    hl: "RSI 60 board: 5 min RSI > 50 ki setting, pichhle ghante ka RSI trend, aur 1R rule wali record book",
  },
  {
    day: "2026-12-22", where: "site",
    en: "Real orders sized for Groww's 5× intraday leverage, with Place and Instant on the board",
    hi: "असली ऑर्डर Groww के 5× इंट्राडे लीवरेज के हिसाब से, बोर्ड पर Place और Instant के साथ",
    hl: "Asli orders Groww ke 5× intraday leverage ke hisaab se, board par Place aur Instant ke saath",
  },
]

/** A change in the language shown. */
export const textOf = (c: Change, lang: string) => (lang === "hi" ? c.hi : lang === "hinglish" ? c.hl : c.en)

/** The changes by day, newest first. */
export function byDay(list: Change[] = CHANGES): [string, Change[]][] {
  const out: [string, Change[]][] = []
  for (const c of list) {
    const last = out.at(-1)
    if (last && last[0] === c.day) last[1].push(c)
    else out.push([c.day, [c]])
  }
  return out
}

/** One day's changes by version, newest first (user, 24 Dec 2026: "split them version wise also in date version also",
 *  "version will have its own child"): an app version's changes together; the website's own (no app version) under "". */
export function byVersion(list: Change[]): [string, Change[]][] {
  const out: [string, Change[]][] = []
  for (const c of list) {
    const k = c.app ?? ""
    const g = out.find(([v]) => v === k)
    if (g) g[1].push(c)
    else out.push([k, [c]])
  }
  return out
}

/** The newest change's day: anything later than the one the user last opened is new to them. */
export const LATEST = CHANGES[0]?.day ?? ""
