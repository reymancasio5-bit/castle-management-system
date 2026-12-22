// Keep related glyphs together for local keyword search. Spaces delimit whole
// emoji, including compound characters such as flags and joined families.
export const categories = [
  ["Smileys", [
    ["smile happy joy laugh grin funny face", "😀 😃 😄 😁 😆 😅 😂 🤣 😊 😇 🙂 🙃 😉 😌 😋 🥲 🫠 🤭 🫢 🫣 🤗"],
    ["love kiss hearts cool party", "🥰 😍 🤩 😘 😗 ☺️ 😚 😙 😛 😝 😜 🤪 😎 🤓 🥳 🥸 🤠 🤑"],
    ["think curious neutral silence confused surprise", "🤔 🫡 🤨 🧐 😐 😑 😶 😶‍🌫️ 😏 😒 🙄 😬 🤐 🤫 🤥 🫥 😮 😲 😯 😦 😧 🤯 😳 🥹"],
    ["sad cry tears please worried angry fear", "😔 😕 🫤 🙁 ☹️ 😣 😖 😫 😩 🥺 😢 😭 😤 😠 😡 🤬 😨 😰 😱 😥 😓 😞 😟"],
    ["sleep sick hot cold tired", "🥵 🥶 😴 🥱 😪 🤤 😵 😵‍💫 🥴 🤢 🤮 🤧 😷 🤒 🤕 😮‍💨"],
    ["monster ghost alien robot skull cat", "😈 👿 👹 👺 🤡 💩 👻 💀 ☠️ 👽 👾 🤖 🎃 😺 😸 😹 😻 😼 😽 🙀 😿 😾 🙈 🙉 🙊"],
  ]],
  ["People", [
    ["hands thumbs up like yes down dislike clap wave hi please pray thanks ok agree high five", "👍 👎 👋 🤚 🖐️ ✋ 🖖 🫱 🫲 🫳 🫴 👌 🤌 🤏 ✌️ 🤞 🫰 🤟 🤘 🤙 👊 🤛 🤜 ✊ 👏 🙌 🫶 👐 🤲 🤝 🙏"],
    ["point writing strong muscle eye look", "👈 👉 👆 🖕 👇 ☝️ 🫵 ✍️ 💅 🤳 💪 🦾 🦿 🦵 🦶 👂 👃 🧠 🫀 🫁 🦷 🦴 👀 👁️ 👅 👄"],
    ["person child family baby man woman people", "👶 🧒 👦 👧 🧑 👱 👨 🧔 👩 🧓 👴 👵 🧕 👳 🧑‍🦱 👩‍🦰 👨‍🦳 👩‍🦲 👤 👥 🫂 👣 👪 👨‍👩‍👧‍👦 👫 👭 👬 💑 💏"],
    ["job work office police doctor chef builder student laptop", "👮 👷 💂 🕵️ 🧑‍⚕️ 👨‍⚕️ 👩‍⚕️ 🧑‍🌾 🧑‍🍳 🧑‍🎓 🧑‍🎤 🧑‍🏫 🧑‍🏭 🧑‍💻 👨‍💻 👩‍💻 🧑‍💼 🧑‍🔧 🧑‍🔬 🧑‍🎨 🧑‍🚒 🧑‍✈️ 🧑‍🚀 🧑‍⚖️"],
    ["gestures shrug facepalm raise hands run dance magic", "🙍 🙎 🙅 🙆 💁 🙋 🧏 🙇 🤦 🤷 🧍 🧎 🚶 🏃 💃 🕺 👯 🧖 🧘 🛀 🛌 🫅 🤴 👸 🎅 🤶 🦸 🦹 🧙 🧚 🧜 🧞 🧟 🥷"],
  ]],
  ["Nature", [
    ["animal pet dog cat bear monkey rabbit lion fox horse unicorn", "🐶 🐱 🐭 🐹 🐰 🦊 🐻 🐼 🐻‍❄️ 🐨 🐯 🦁 🐮 🐷 🐽 🐸 🐵 🐒 🦍 🦧 🐴 🦄 🦓 🫎 🫏 🐺 🐗 🐕 🦮 🐈 🐾"],
    ["bird chicken duck insect butterfly bee worm bug", "🐔 🐧 🐦 🐤 🐣 🐥 🦆 🦅 🦉 🦇 🪿 🦜 🦢 🐓 🦃 🦤 🦚 🦩 🕊️ 🪶 🐝 🪲 🐛 🦋 🐌 🐞 🐜 🪰 🦟 🦗 🕷️ 🕸️ 🦂"],
    ["fish ocean whale dolphin reptile turtle dragon", "🐢 🐍 🦎 🦖 🦕 🐙 🦑 🦐 🦞 🦀 🪼 🪸 🐡 🐠 🐟 🐬 🐳 🐋 🦈 🦭 🐊 🐲 🐉 🐚"],
    ["elephant giraffe farm wildlife", "🐆 🐅 🐃 🦬 🐂 🐄 🦌 🐪 🐫 🦙 🦒 🐘 🦏 🦛 🐎 🐖 🐏 🐑 🐐 🦘 🐇 🦝 🦨 🦡 🦫 🦦 🦥 🐁 🐀 🐿️ 🦔"],
    ["tree plant garden flower rose green leaf", "🌵 🎄 🌲 🌳 🌴 🪵 🌱 🌿 ☘️ 🍀 🎍 🪴 🎋 🍃 🍂 🍁 🍄 🪨 🌾 💐 🌷 🪷 🌹 🥀 🪻 🌺 🌸 🌼 🌻"],
    ["sun moon sky star sparkles space earth", "🌞 🌝 🌛 🌜 🌚 🌕 🌖 🌗 🌘 🌑 🌒 🌓 🌔 🌙 🌎 🌍 🌏 🪐 💫 ⭐ 🌟 ✨ ☄️ 🌠 🌌"],
    ["weather fire light rain snow water wind rainbow", "☀️ 🌤️ ⛅ 🌥️ ☁️ 🌦️ 🌧️ ⛈️ 🌩️ ⚡ 🔥 🌪️ 🌈 ❄️ ☃️ ⛄ 🌬️ 🌫️ 🌊 ☔ 💧 💦 🫧"],
  ]],
  ["Food", [
    ["fruit apple orange lemon banana grapes berry strawberry peach avocado", "🍏 🍎 🍐 🍊 🍋 🍌 🍉 🍇 🍓 🫐 🍈 🍒 🍑 🥭 🍍 🥥 🥝 🍅 🍆 🥑"],
    ["vegetables salad carrot hot pepper", "🫛 🥦 🥬 🥒 🌶️ 🫑 🌽 🥕 🫒 🧄 🧅 🥔 🍠 🫚 🍄‍🟫"],
    ["breakfast lunch dinner pizza burger food", "🥐 🥯 🍞 🥖 🥨 🧀 🥚 🍳 🥞 🧇 🥓 🥩 🍗 🍖 🌭 🍔 🍟 🍕 🫓 🥪 🥙 🧆 🌮 🌯 🫔 🥗 🍲 🍝 🍜 🫕 🥫 🍛"],
    ["rice sushi chinese japanese dumpling seafood", "🍣 🍱 🥟 🦪 🍤 🍙 🍚 🍘 🍥 🥠 🥮 🍢 🍡"],
    ["cake birthday sweet ice cream chocolate dessert cookie", "🍧 🍨 🍦 🥧 🧁 🍰 🎂 🍮 🍭 🍬 🍫 🍿 🍩 🍪 🌰 🥜 🍯"],
    ["coffee tea cake cheers beer wine bar drink", "🍼 🥛 ☕ 🫖 🍵 🧃 🥤 🧋 🍶 🍺 🍻 🥂 🍷 🥃 🍸 🍹 🧉 🍾 🧊 🥄 🍴 🍽️ 🥣 🥢 🫙"],
  ]],
  ["Activities", [
    ["sports play ball football basketball golf tennis medal trophy winner", "⚽ 🏀 🏈 ⚾ 🥎 🎾 🏐 🏉 🥏 🎱 🪀 🏓 🏸 🏒 🏑 🥍 🏏 🪃 🥅 ⛳ 🪁 🏹 🎣 🤿 🥊 🥋 🏆 🥇 🥈 🥉 🏅 🎖️"],
    ["sport swim bike walk hike ski run", "⛸️ 🥌 🛷 🎿 ⛷️ 🏂 🪂 🏋️ 🤼 🤸 ⛹️ 🤺 🤾 🏌️ 🏇 🏄 🏊 🤽 🚣 🧗 🚴 🚵 🤹"],
    ["music art film theater game target dart", "🎪 🎭 🩰 🎨 🎬 🎤 🎧 🎼 🎹 🥁 🪘 🎷 🎺 🪗 🎸 🪕 🎻 🪈 🎲 ♟️ 🎯 🎳 🎮 🎰 🧩 🃏 🀄 🎟️ 🎫"],
    ["party celebrate gift holiday birthday confetti balloon ribbon", "🎉 🎊 🎁 🎀 🎈 🎂 🎇 🎆 🧨 🧧 🎐 🎏 🎎 🪩 🪅 🪄 🧸"],
  ]],
  ["Places", [
    ["car road taxi truck bus travel", "🚗 🚕 🚙 🚌 🚎 🏎️ 🚓 🚑 🚒 🚐 🛻 🚚 🚛 🚜 🛴 🚲 🛵 🏍️ 🛺 🚨 🚔 🚍 🚘 🚖 🛞 🛣️ 🛤️ 🚦 🚥 🚧 ⛽ 🚏"],
    ["train travel plane airport fly rocket space boat", "🚡 🚠 🚟 🚃 🚋 🚞 🚝 🚄 🚅 🚈 🚂 🚆 🚇 🚊 🚉 ✈️ 🛫 🛬 🛩️ 💺 🛰️ 🚀 🛸 🚁 🛶 ⛵ 🚤 🛥️ 🛳️ ⛴️ 🚢 ⚓ 🛟"],
    ["beach holiday vacation mountain park city sunrise night", "🏝️ 🏖️ 🏜️ 🌋 ⛰️ 🏔️ 🗻 🏕️ ⛺ 🛖 🏞️ 🛤️ 🎡 🎢 🎠 ⛲ ⛱️ 🗺️ 🗿 🗽 🗼 🌁 🌃 🏙️ 🌄 🌅 🌆 🌇 🌉"],
    ["home house building hotel castle office business city property listing", "🏠 🏡 🏘️ 🏚️ 🏗️ 🏭 🏢 🏬 🏣 🏤 🏥 🏦 🏨 🏪 🏫 🏩 💒 🏛️ 🏰 🏯 ⛪ 🕌 🛕 🕍 🕋 ⛩️"],
  ]],
  ["Objects", [
    ["work technology phone call computer camera photo video music", "⌚ 📱 📲 💻 ⌨️ 🖥️ 🖨️ 🖱️ 🕹️ 💽 💾 💿 📀 📷 📸 📹 🎥 📽️ 🎞️ 📞 ☎️ 📟 📠 📺 📻 🎙️ 📡 🔋 🔌"],
    ["clock time idea light money payment key tools", "🕰️ ⏰ ⏱️ ⏲️ ⌛ ⏳ 🔦 💡 🕯️ 💰 💵 💴 💶 💷 💸 💳 🪙 💎 ⚖️ 🧰 🪛 🔧 🔨 ⚒️ 🛠️ 🧱 🪚 🪜 ⚙️ 🧲 🗝️ 🔑 🔒 🔓"],
    ["comfort room bed cleaning door furniture toiletries medical", "🚪 🪟 🪞 🛏️ 🛋️ 🪑 🚽 🛁 🚿 🛎️ 🧳 🧼 🫧 🧽 🧴 🧻 🧹 🪣 🧺 🧯 🧷 🗑️ 🩹 💊 💉 🩺 🧪 🩸"],
    ["office mail calendar date folder file paper pen note pin location book work", "💼 📦 ✉️ 📧 📩 📨 💌 📤 📥 📬 📮 📜 📄 📃 📈 📉 📊 🗒️ 🗓️ 📆 📅 📇 🗃️ 📋 📁 📂 🗂️ 🗞️ 📰 📓 📔 📕 📗 📘 📙 📚 📖 🔖 📎 🖇️ 📐 📏 📌 📍 ✂️ 🖊️ ✒️ 🖌️ 🖍️ 📝 ✏️ 🔍 🔎"],
    ["clothes shirt shoes dress glasses shopping bag", "🧥 🥼 👔 👕 👖 👗 👘 🥻 🩳 🩱 👚 🧢 🎩 👑 🧣 🧤 🧦 👟 👞 👠 👡 👢 🥾 👜 🎒 🛍️ 🛒 👓 🕶️ 💄 💍"],
  ]],
  ["Symbols", [
    ["love heart red orange yellow green blue purple black white", "❤️ 🧡 💛 💚 🩵 💙 💜 🩷 🤎 🖤 🩶 🤍 💔 ❤️‍🔥 ❤️‍🩹 ❣️ 💕 💞 💓 💗 💖 💘 💝 💟"],
    ["check done yes no warning alert question help urgent stop", "✅ ☑️ ✔️ ❌ ❎ ⭕ 💯 ❗ ❕ ❓ ❔ ‼️ ⁉️ ⚠️ 🚫 ⛔ 🛑 🆘 🟢 🟡 🔴 🟠 🔵 🟣 🟤 ⚫ ⚪ 🟩 🟨 🟥 🟧 🟦 🟪 🟫 ⬛ ⬜"],
    ["megaphone bell chat speak music sound", "📣 📢 🔔 🔕 🔈 🔉 🔊 🔇 🎵 🎶 📯 💬 🗨️ 🗯️ 💭 💢 💥 💤 💨 🔗"],
    ["sign arrow direction play free new information", "✳️ ♻️ 🌐 🔰 💹 🔆 🔅 🆗 🆕 🆓 🆒 🆙 🆚 ℹ️ 🅿️ ♿ 🚻 🚺 🚹 🚼 ⬆️ ↗️ ➡️ ↘️ ⬇️ ↙️ ⬅️ ↖️ ↕️ ↔️ 🔄 🔃 ↩️ ↪️ 🔀 🔁 🔂 ▶️ ⏸️ ⏭️ ⏮️ ⏩ ⏪ ⏹️ ⏺️ ➕ ➖ ➗ ✖️ ♾️"],
  ]],
  ["Flags", [
    ["flag rainbow finish", "🏁 🚩 🎌 🏴 🏳️ 🏳️‍🌈 🏳️‍⚧️ 🏴‍☠️"],
  ]],
] as const;

const regions = "AC AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CP CR CU CV CW CX CY CZ DE DG DJ DK DM DO DZ EA EC EE EG EH ER ES ET EU FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU IC ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TA TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM UN US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW";
const names = new Intl.DisplayNames("en", { type: "region" });
const flags = regions.split(" ").map(code => ({
  glyph: Array.from(code, letter => String.fromCodePoint(0x1f1e6 + letter.charCodeAt(0) - 65)).join(""),
  terms: "flag " + code.toLowerCase() + " " + names.of(code)?.toLowerCase(),
}));

export const emoji = categories.map(([name, groups]) => {
  const items = groups.flatMap(([keys, values]) => values.split(" ").map(glyph => ({
    glyph, terms: name.toLowerCase() + " " + keys,
  })));
  return name === "Flags" ? items.concat(flags) : items;
});
