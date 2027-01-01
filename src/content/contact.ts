// How a message reaches Aditya: the form on /lite and the message desk in the Comms Array both use
// this (src/contact). Web3Forms sends it on as an email; the key only lets people write to him, so it
// is safe in the page (from web3forms.com, free: 250 messages a month).
// If the key is ever emptied the form opens the visitor's own mail app with the message filled in.
export const contact = {
  endpoint: "https://api.web3forms.com/submit",
  key: "88230a36-f9f5-4058-a50e-260ee4b13165",
  subject: "A message from the ring",
  /** the longest message, and name, it takes (characters) */
  max: { text: 2000, name: 80 },
};
