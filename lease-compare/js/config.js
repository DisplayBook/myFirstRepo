// The server that looks up car reviews: the Trip Planner's Cloudflare Worker
// (workers/trip-ai/worker.js), which holds the Anthropic key. It is sent only a car's make and model.
// Set to '' to turn this off and show links to the review sites instead. If you change it,
// change connect-src in index.html too.
export const reviewServer = 'https://trip-ai.ybk9dngrdm.workers.dev';
