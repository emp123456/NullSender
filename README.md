# NullSender

Envio de arquivos **direto entre navegadores** (P2P via WebRTC) com privacidade
**zero-knowledge**. O arquivo é cifrado no navegador com **AES-256-GCM** antes
de sair da máquina; nenhum servidor armazena, recebe ou vê o arquivo — apenas
um servidor de *sinalização* conecta as duas pontas.

```
┌──────────────────────────────────────┐        ┌──────────────────────────────────────┐
│            SENDER (navegador)        │        │            RECEIVER (navegador)      │
│  1. seleciona arquivo                │        │  1. abre o link /v/ID#k=CHAVE        │
│  2. gera chave AES-256-GCM + IV      │        │  2. pega ID da rota e chave do hash  │
│  3. cria uma sessão P2P              │  WebRTC │  3. conecta direto ao remetente      │
│  4. gera o link /v/ID#k=CHAVE        │ ◄────► │  4. recebe o payload cifrado         │
│  5. espera o destinatário            │ (DTLS) │  5. decifra em tempo real            │
│  6. cifra e transmite na hora        │        │  6. grava no disco                   │
└──────────────────────────────────────┘        └──────────────────────────────────────┘
         │                                                          │
         └───────────────  sinalização (só conecta)  ───────────────┘
                          (PeerServer — não vê arquivos)
```

## Repositório

```
NullSender/
├── frontend/            Next.js 14 (App Router) + Tailwind — UI + motor criptográfico
│   ├── app/             páginas: / (sender), /v/[id] (receiver), /about (auditoria)
│   ├── components/      UploadCard, DownloadCard, Header
│   ├── lib/crypto/      engine (AES-GCM), sha256, format (payload NS02)
│   ├── lib/wire.ts      framing do DataChannel (controle + dados)
│   ├── lib/rtc.ts       sessões Sender/Receiver (PeerJS)
│   └── test/            testes do motor criptográfico e do wire protocol
├── signaling/           PeerServer (servidor de sinalização WebRTC, ~20 linhas)
└── render.yaml          Blueprint da Render (frontend + sinalização, tier grátis)
```

## Funcionalidades

- Criptografia **AES-GCM-256** no cliente via **Web Crypto API** (acelerada por hardware).
- Chave no **fragmento da URL** (`#k=...&s=...`) — nunca enviada em requisições HTTP.
- **Senha opcional**: PBKDF2-SHA256 com salt aleatório e 150.000 iterações; deriva uma
  segunda chave combinada (XOR) com a chave do link.
- **Queimar após leitura**: o remetente encerra a sessão no primeiro download —
  como não existe storage, o arquivo simplesmente não existe mais em lugar nenhum.
- **Expiração**: a sessão do remetente espera por um destinatário até o TTL; depois, se encerra.
- **Limite de downloads** por sessão (recepção em sequência).
- **Metadados ofuscados**: nome, MIME e tamanho reais cifrados dentro do payload.
- **Streaming por chunks de 5 MB** (AES-GCM) e **datagramas de 64 KB** no canal WebRTC.
- **Backpressure** nativo no DataChannel — arquivos de **vários GB** sem estourar RAM.
- **Gravação direta no disco** no receiver via File System Access API (Chrome/Edge).

## Limites e requisitos

- O único servidor é o de **sinalização** (PeerServer): troca oferta/resposta ICE,
  não recebe o arquivo, a chave, a senha ou o nome.
- O canal WebRTC é criptografado **ponto a ponto (DTLS)** entre os dois navegadores.
- Para conectar-se através de NATs, o navegador usa STUN público (Google/Cloudflare).
  Redes simétricas podem exigir TURN — não incluído (sem plano gratuito confiável).
- O **remetente precisa manter a aba aberta** durante a transferência.
- Sem a chave do fragmento, o payload é irrecuperável (por design).

## Formato do payload (`NS02`)

```
[4]  magic "NS02"   [1] flags (bit0 = hasPassword)
[12] IV             [16] salt (se hasPassword)
[8]  tamanho real do arquivo (u64 BE)
[4]  tamanho dos metadados cifrados (u32 BE)
[..] metadados cifrados  (chunk AES-GCM, nonce 1)
[..] dados cifrados      (chunks AES-GCM de 5 MB, nonce 2,3,4...)
```

Cada chunk usa nonce = IV com os 4 primeiros bytes = contador, e AAD que amarra o
índice do chunk (impede permutação). Cada chunk carrega o GCM-tag de 16 bytes:
qualquer alteração invalida a autenticação.

## Rodando localmente

```bash
# 1. sinalização (porta 9000)
cd signaling && npm install && node index.js

# 2. frontend (porta 3000)
cd frontend && npm install
cp .env.example .env.local   # PEERJS_HOST=localhost, PORT=9000, SECURE=false
npm run dev
```

Abra `http://localhost:3000`, selecione um arquivo e gere o link. Em outra aba
(ou outra máquina), abra o link: a transferência começa.

### Testes

```bash
cd frontend && npm test    # motor criptográfico + wire protocol
```

## Deploy (100% no tier gratuito, sem cartão)

Suba o repositório no GitHub e importe no [Render](https://render.com) com o
`render.yaml` (dois serviços web no plano grátis):

| Serviço              | Root     | Variáveis                                                          |
| -------------------- | -------- | ------------------------------------------------------------------ |
| `nullsender`         | frontend | `NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_PEERJS_HOST`, `_PORT`, `_SECURE` |
| `nullsender-signaling` | signaling | `PORT` (interno)                                                   |

Edite em `render.yaml` os valores de `NEXT_PUBLIC_SITE_URL` e
`NEXT_PUBLIC_PEERJS_HOST` (hostname do serviço de sinalização, sem `https://`)
para os nomes reais que a Render criar.

> Dica: se o PeerServer ficar em modo sleep (tier grátis), a primeira conexão
> pode demorar alguns segundos para "acordá-lo" — o PeerJS reconecta
> automaticamente.

## Segurança

- A chave, o IV, o salt e a senha nunca deixam o navegador.
- O servidor de sinalização registra apenas IDs de peer e timestamps.
- A criptografia é feita em chunks autenticados — qualquer adulteração invalida
  o GCM-tag e o arquivo é rejeitado.
- Todo o código de criptografia roda no cliente (`frontend/lib/crypto/`) e é
  auditável na página `/about`.
