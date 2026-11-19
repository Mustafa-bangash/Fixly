import { AppError } from "../utils/apperror.js";

const contactMessage = "Contact details and off-platform arrangements cannot be shared before booking. Keep the conversation on Fixly.";

const email = /(?<![\p{L}\d.!#$%&'*+/=?^_`{|}~-])[\p{L}\d.!#$%&'*+/=?^_`{|}~-]{1,64}\s*@\s*(?:[\p{L}\d-]+\s*\.\s*)+[\p{L}]{2,}/iu;
const writtenEmail = /[\w.+-]+\s*(?:\[at\]|\(at\)|\s+at\s+)\s*[a-z\d-]+\s*(?:\[dot\]|\(dot\)|\s+dot\s+)\s*[a-z]{2,}\b/i;
const contactDomain = /(?<![\w.-])(?:www\.)?(?:wa\.me|(?:[\w-]+\.)*whatsapp\.com|t\.me|telegram\.(?:me|org)|signal\.me|m\.me|messenger\.com|discord\.(?:gg|com)|(?:[\w-]+\.)*(?:instagram\.com|facebook\.com|snapchat\.com|tiktok\.com|wechat\.com|skype\.com)|x\.com|twitter\.com|(?:[\w-]+\.)*linkedin\.com)(?![\w.-])/i;
const mapLocationLink = /(?<![\w.-])(?:maps\.app\.goo\.gl\/[\w-]+|goo\.gl\/maps\/[\w-]+|(?:www\.)?google\.com\/maps\/(?:place\/|@)\S+|maps\.apple\.com\/\?(?:[^\s#&]+&)*(?:ll|address|sll)=[^\s&#]+)/i;
const directContactRequest = /\b(?:please\s+)?(?:call|phone|ring|email|e-mail|text)\s+me(?=\s*(?:[.!?]|$)|\s+(?:instead|directly|privately|later|back|at\s|on\s+(?:my|your)\b))|\b(?:send|share|give)\s+(?:me\s+)?(?:your|my)\s+(?:(?:personal|mobile)\s+)?(?:phone number|mobile number|email address)\b/i;
const platforms = "whats\\s*app|telegram|signal|messenger|discord|instagram|facebook|snapchat|tiktok|wechat|skype";
const moveChat = new RegExp(`\\b(?:contact|call|text|message|dm|ping|reach|follow|add|find|chat|talk|continue|switch|connect)\\b[^.!?\\n]{0,45}\\b(?:on|via|through|to|using)\\s+(?:${platforms})\\b|\\b(?:${platforms})\\s+me\\b|\\b(?:call|text|message|email|contact|reach)\\s+me\\s+(?:on|at|via)\\s+(?:https?://|www\\.)`, "i");
const contactHandle = new RegExp(`\\b(?:${platforms})\\b\\s*(?:username|handle|id|profile|is|:)?\\s*[:=]?\\s*@[\\w.]{2,}|\\b(?:dm|message|contact|reach|add|find|follow)\\s+(?:me\\s+(?:at\\s+)?)?@[\\w.]{2,}|\\b(?:my\\s+)?(?:${platforms})\\s+(?:username|handle|id)\\s*(?:is\\s+|[:=]\\s*)[\\w.]{2,}`, "i");
const offPlatformDealPatterns = [
  /\b(?:outside|off|bypass|skip|avoid)\s+(?:of\s+)?(?:the\s+)?fixly\b/i,
  /\b(?:bypass|skip|avoid|ignore)\s+(?:the\s+)?(?:(?:official|fixly|in[ -]app)\s+)?(?:booking|provider selection|bid(?:ding)?)(?:\s+process)?\b/i,
  /\b(?:book|hire|pay)\s+(?:(?:me|you|us)\s+)?(?:directly|privately|off[ -]platform)\b/i,
  /\b(?:book|hire)\s+(?:me|you|us)\s+without\s+(?:the\s+)?(?:fixly|(?:official\s+)?booking)\b/i,
  /\b(?:make|agree(?:\s+on)?|arrange|do|cut)\s+(?:a\s+|the\s+)?(?:private|off[ -]platform|side)\s+(?:deal|booking)\b/i,
  /\b(?:take|move|continue)\s+(?:this|it|the (?:chat|booking|deal))\s+(?:off[ -]platform|outside (?:the )?(?:app|platform))\b/i,
  /\b(?:deal|book|work|arrange\s+(?:it|the\s+(?:job|repair)))\s+(?:with\s+(?:me|you)\s+)?(?:off[ -]platform|privately)\b/i,
];
const exactAddressPatterns = [
  /\b(?:house|flat|apartment|apt\.?|plot)\s*(?:(?:no\.?|number|#)\s*)?\d+[a-z]?(?:[-/]\d+[a-z]?)?\s*[,/-]?\s*(?:[\p{L}\d-]+\s+){0,3}(?:street|st\.?|road|rd\.?|lane|avenue|ave\.?|block|sector|building)\b/iu,
  /\b\d{1,6}[a-z]?\s+(?:[\p{L}][\p{L}\d'-]*\s+){1,4}(?:street|st\.?|road|rd\.?|avenue|ave\.?|lane|drive|boulevard|court|way)\b/iu,
  /\b(?:my|our|the|home|exact|full|service)\s+(?:home\s+)?address\s*(?:is\s+|:\s*)\d+[a-z]?\b/iu,
];
const coordinatePair = /(?<![\w.])([+-]?\d{1,3}\.\d{3,})\s*[,;]\s*([+-]?\d{1,3}\.\d{3,})(?![\w.]|\s*(?:mm|cm|m|inches|feet|volts|amps)\b)/gi;
const labeledCoordinates = /\b(?:gps(?:\s+coordinates)?|coordinates|lat(?:itude)?)\s*[:=]?\s*\(?([+-]?\d{1,3}(?:\.\d+)?)\s*[,;]\s*(?:(?:lon(?:gitude)?|lng)\s*[:=]?\s*)?([+-]?\d{1,3}(?:\.\d+)?)(?![\w.])/gi;

function containsCoordinates(text) {
  return [coordinatePair, labeledCoordinates].some(pattern => [...text.matchAll(pattern)]
    .some(([, latitude, longitude]) => Math.abs(Number(latitude)) <= 90 && Math.abs(Number(longitude)) <= 180));
}

function containsPhone(text) {
  const separatedPakistanMobile = /(?<![\w-])(?:0|(?:\+|00)?92)?3\d{2} *[/|] *\d{3} *[/|] *\d{4}(?![\w-])/;
  if (separatedPakistanMobile.test(text)) return true;
  const candidates = text.matchAll(/(?<![\w-])(?:\+\s*)?(?:\(\s*\d{2,4}\s*\)|\d)[\d .()\-]{6,}\d(?![\w-])/g);
  for (const { 0: candidate, index } of candidates) {
    const digits = candidate.replace(/\D/g, "");
    const isPakistanMobile = /^(?:0|(?:00)?92)?3\d{9}$/.test(digits);
    const isInternational = /^(?:\+|00)/.test(candidate) && digits.length >= 10 && digits.length <= 17;
    const isGroupedLandline = digits.length >= 10 && digits.length <= 12 &&
      /^0[1-9]\d{1,3}[ .-][2-9]\d{5,7}$/.test(candidate);
    const isNanp = /^(?:1[ .-]?)?(?:\([2-9]\d{2}\)|[2-9]\d{2})[ .-]?[2-9]\d{2}[ .-]?\d{4}$/.test(candidate);
    const preceding = text.slice(Math.max(0, index - 45), index);
    const phoneContext = /\b(?:phone|mobile|cell|landline|whats\s*app|(?:call|text|reach|contact)\s+me)\b[^.!?\n]{0,24}$/i
      .test(preceding);
    if (!phoneContext && /^\d+$/.test(candidate) &&
        /\b(?:model|part|serial|sku)\s*(?:number|no\.?)?\s*[:#=]?\s*$/i.test(preceding)) continue;
    if (isPakistanMobile || isInternational || isGroupedLandline || isNanp ||
        (phoneContext && digits.length >= 7 && digits.length <= 15)) return true;
  }
  return false;
}

const digitWord = "zero|oh|one|two|three|four|five|six|seven|eight|nine";
const digitSeparator = /[\s.,:;()/|\[\]-]+/;
const spokenToken = String.raw`(?:(?:double|triple)${digitSeparator.source}(?:${digitWord}|\d)|${digitWord}|\d+)`;
const spokenSequence = new RegExp(
  String.raw`(?<![\p{L}\p{N}_])${spokenToken}(?:${digitSeparator.source}${spokenToken})*(?![\p{L}\p{N}_])`,
  "giu",
);
const identifierContext = /\b(?:model|part|serial|sku)(?:\s+(?:number|no\.?|code|id))?\s*(?:[:#=]\s*|is\s+)?$/i;

function containsSpokenPhone(text) {
  for (const { 0: sequence, index } of text.matchAll(spokenSequence)) {
    // The existing phone rules handle sequences made entirely of numeric digits.
    if (!/[a-z]/i.test(sequence)) continue;
    if (identifierContext.test(text.slice(Math.max(0, index - 45), index))) continue;

    let digitCount = 0;
    let repeat = 1;
    for (const token of sequence.toLowerCase().split(digitSeparator)) {
      if (token === "double" || token === "triple") {
        repeat = token === "double" ? 2 : 3;
      } else {
        digitCount += repeat * (/^\d+$/.test(token) ? token.length : 1);
        repeat = 1;
      }
    }
    if (digitCount >= 10 && digitCount <= 15) return true;
  }
  return false;
}

export function assertPreBidMessagePrivacy(content) {
  const normalized = content.normalize("NFKC")
    .replace(/\p{Cf}/gu, "")
    .replace(/[\u0660-\u0669\u06f0-\u06f9]/g, digit => String(digit.charCodeAt(0) & 15))
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .replace(/[^\S\r\n]/g, " ");

  if (email.test(normalized) || writtenEmail.test(normalized) ||
      contactDomain.test(normalized) || /\b(?:mailto|tel|sms|whatsapp|tg|skype):/i.test(normalized) ||
      moveChat.test(normalized) || contactHandle.test(normalized) ||
      directContactRequest.test(normalized) || mapLocationLink.test(normalized) ||
      containsPhone(normalized) || containsSpokenPhone(normalized) || containsCoordinates(normalized) ||
      exactAddressPatterns.some(pattern => pattern.test(normalized)) ||
      offPlatformDealPatterns.some(pattern => pattern.test(normalized))) {
    throw new AppError(contactMessage, 400);
  }
}
