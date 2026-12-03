// packages/features/ai/src/chatbot/react/loadChatWindow.ts

/**
 * @fileoverview Loader of the chat panel's module
 * @description The panel (`ChatWindow`: conversation UI, markdown, forms) is a separate chunk,
 * loaded on intent: a tap, or the pointer or focus reaching the launcher. One loader for the
 * widget (`lazy`) and the launcher (prefetch), so both share one request.
 *
 * @version 0.1.0
 * @since 0.3.12
 * @author AMBROISE PARK Consulting
 */

/** Imports the panel's module (cached by the bundler after the first call). */
export const loadChatWindow = () => import('./ChatWindow');
