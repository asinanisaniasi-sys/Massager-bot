const chalk = require("chalk");
const moment = require("moment-timezone");

let consoleName = "INBOX BOT";

const colors = [
  "FF9900", "FFFF33", "33FFFF", "FF99FF",
  "FF3366", "FFFF66", "FF00FF", "66FF99",
  "00CCFF", "FF0099", "FF0066", "7900FF",
  "93FFD8", "CFFFDC", "FF5B00", "3B44F6",
  "A6D1E6", "7F5283", "A66CFF", "F05454",
  "FCF8E8", "94B49F", "47B5FF", "B8FFF9",
  "42C2FF", "FF7396"
];

function randomColor() {
  return colors[Math.floor(Math.random() * colors.length)];
}

function init(name) {
  if (name) consoleName = name;
}

function log({
  threadID = "Unknown",
  senderID = "Unknown",
  content = "",
  isGroup = false
} = {}) {
  const time = moment.tz("Asia/Dhaka").format("LLLL");
  const preview = String(content).slice(0, 120);
  const label = isGroup ? "Group Thread ID" : "Inbox Thread ID";

  console.log(
    chalk.hex("#" + randomColor())(`[💬]→ ${label}: ${threadID}`) +
      "\n" +
      chalk.hex("#" + randomColor())(`[📝]→ Sender ID: ${senderID}`) +
      "\n" +
      chalk.hex("#" + randomColor())(`[📩]→ Content: ${preview}`) +
      "\n" +
      chalk.hex("#" + randomColor())(`[ ${time} ]`) +
      "\n" +
      chalk.hex("#" + randomColor())(`◆━━━━━━━━◆${consoleName}◆━━━━━━━━◆`) +
      "\n"
  );
}

module.exports = {
  init,
  log
};
