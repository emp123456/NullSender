/**
 * NullSender — PeerServer (sinalização WebRTC).
 *
 * Este servidor NUNCA vê os arquivos: ele apenas troca oferta/resposta ICE
 * entre os dois navegadores (sender e receiver) para que o canal de dados
 * WebRTC seja estabelecido diretamente entre eles (P2P).
 */
const { PeerServer } = require("peer");

const port = Number(process.env.PORT) || 9000;

PeerServer({
  port,
  path: "/",
  allow_discovery: false,
});

console.log(`[nullsender-signaling] PeerServer ouvindo na porta ${port}`);
