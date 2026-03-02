const chats = new Map();

/**
 * Get chat history
 */
export function getChat(chatId) {
  if (!chats.has(chatId)) {
    chats.set(chatId, []);
  }
  return chats.get(chatId);
}

/**
 * Add message to chat
 */
export function addMessage(chatId, message) {
  const chat = getChat(chatId);
  chat.push(message);

}
