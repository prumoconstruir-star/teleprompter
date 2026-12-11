# Teleprompter

Este é um teleprompter que acompanha a sua voz. O texto só anda quando você fala as palavras do roteiro. Se você fica em silêncio ou improvisa, ele fica parado. Ele também grava o vídeo com a câmera do próprio celular ou tablet.

---

## 1. Abrir no computador (para testar)

No Terminal, entre na pasta `teleprompter` e rode:

```bash
python3 -m http.server 8080
```

Depois abra **http://localhost:8080** no Chrome, no Edge ou no Safari.

> Abrir o `index.html` com dois cliques não funciona. O navegador só libera câmera e microfone em `localhost` ou em um endereço `https`.

## 2. Endereço online (celular e tablet)

O app está publicado no GitHub Pages da conta **prumoconstruir-star**:

**https://prumoconstruir-star.github.io/teleprompter/**

- Repositório: https://github.com/prumoconstruir-star/teleprompter (público; roteiros e vídeos **não** ficam lá, só nos aparelhos).
- Para atualizar: mude os arquivos, depois `git add -A && git commit -m "..." && git push`. Em 1 ou 2 minutos o site novo está no ar, e os aparelhos pegam a versão nova na próxima vez que abrirem o app com internet.
- O envio tem que ser pelo `git` (Terminal), não pelo botão "Upload files" do site do GitHub: o navegador recusa arquivos acima de 25 MB, e o modelo de voz (`models/pt/model.tar.gz`) tem 31 MB.

> Alternativa sem GitHub: o **Netlify Drop** (https://app.netlify.com/drop). É arrastar a pasta `teleprompter` inteira para a página e você recebe um endereço `https`.

## 3. Instalar como app

- **iPhone e iPad (Safari):** toque em Compartilhar e depois em **Adicionar à Tela de Início**.
- **Android (Chrome):** abra o menu ⋮ e toque em **Instalar app**.
- **Computador (Chrome e Edge):** clique no ícone de instalar na barra de endereço.

Instalado, ele abre em tela cheia, sem a barra do navegador, e funciona sem internet depois do primeiro uso.

## 4. Primeiro uso em cada aparelho: "Testar este aparelho"

Antes de gravar com um celular ou tablet novo, abra **Testar este aparelho**, no menu de roteiros. Esse teste confere:

- câmera, microfone e o formato do vídeo (MP4 ou WebM);
- uma gravação de 5 segundos, para você ouvir e ver o resultado;
- a voz acompanhando uma frase. As palavras ficam verdes conforme você lê.

Na primeira vez ele baixa o reconhecimento de voz (31 MB). Depois fica guardado no aparelho.

---

## Como usar

### Roteiros
- Escreva ou cole o texto. Tudo é salvo sozinho, no próprio aparelho.
- O que estiver **entre colchetes** vira lembrete. Ele aparece em azul e não precisa ser lido. Exemplo: `[olhar para a câmera 2]`.
- Números podem ser escritos em algarismos, como "2024", "150" ou "90%". O sistema entende quando você fala por extenso.

### Os dois modos (escolhidos ao tocar em Iniciar)

**Gravar com este aparelho.** Use para gravar selfie no celular ou no tablet.
- O texto fica numa faixa logo abaixo da câmera, para o seu olhar ficar perto da lente. O texto **não aparece no vídeo**.
- Toque no **botão vermelho**. Vem a contagem 3, 2, 1, e aí a gravação e o texto começam juntos.
- O botão ▶ serve para **ensaiar sem gravar**.
- Escolha o formato **9:16** (Reels, TikTok, Shorts) ou **16:9** (YouTube), a câmera frontal ou traseira e a qualidade (720p, 1080p ou 4K, se o aparelho permitir).
- Ao parar, abre a revisão do take: **Salvar no aparelho**, **Baixar arquivo**, **Regravar** ou **Descartar**.
  - No iPhone, "Salvar no aparelho" abre a folha de compartilhar. Escolha **Salvar vídeo** e ele vai para o app Fotos.
  - **Regravar** volta o texto para onde aquele take começou.
- Para regravar só um trecho, toque na palavra onde quer começar e depois no botão vermelho.

**Só teleprompter.** Use o tablet para o cliente ler enquanto a sua câmera profissional grava.
- **Modo cliente:** esconde todos os botões, para ninguém tocar sem querer. Para mostrar os botões, **segure o dedo na tela por 1 segundo**.
- **Espelhar:** use quando o tablet estiver num vidro de teleprompter na frente da lente.

### Como o texto acompanha a voz
- O texto anda só quando reconhece as palavras do roteiro.
- Se o reconhecedor perder uma ou duas palavras, ele pula e continua.
- Se você improvisar, ele fica parado. Quando você volta ao roteiro, ele continua.
- Se você pular um parágrafo inteiro, ele encontra o ponto certo assim que você lê 4 palavras seguidas de lá.
- O texto nunca volta sozinho. Para voltar, toque na palavra ou use as setas.
- O status no alto mostra **Ouvindo**, **Aguardando você** (sem fala há alguns segundos) ou **Pausado**.

### Ajustes (botão de controles deslizantes)
- Tamanho da letra, largura da coluna, altura da linha de leitura e quantas linhas aparecem na gravação.
- Cores: branco no preto, amarelo no preto ou preto no branco.
- Espelhar na horizontal ou na vertical.
- Rolagem pela voz ou em **velocidade fixa** (palavras por minuto). Na velocidade fixa dá para arrastar o texto com o dedo.
- Reconhecimento de voz:
  - **Offline** é o padrão no celular e no tablet. Funciona sem internet e a voz não sai do aparelho.
  - **Do navegador** é o padrão no computador. Precisa de internet no Chrome.
- Tolerância: rigorosa, normal ou flexível.
- "Gravar a voz sem filtros" deixa o som mais natural. Desligue se houver muito eco ou ruído.

### Atalhos (teclado e controles ou pedais Bluetooth)
`Espaço` pausa e continua · `←` `→` andam uma palavra · `↑` `↓` / `Page Up` `Page Down` andam uma linha · `Home` volta ao início · `G` grava · `M` espelha · `F` tela cheia · `+` `−` mudam o tamanho da letra · `Esc` sai

---

## Limites que você precisa saber

- **Qualidade da câmera pelo navegador:** geralmente até 1080p a 30 quadros por segundo, sem estabilização, HDR ou modo cinema do app de câmera. Para o máximo de qualidade, use o modo "Só teleprompter" num aparelho e grave com o app de câmera de outro.
- **Navegadores:** funciona no Safari (iPhone e iPad) e no Chrome ou Edge (Android e computador). O Firefox não tem a voz do navegador, mas a voz offline funciona nele.
- **Vídeos ficam no navegador até você salvar.** Salve os takes na galeria e apague os antigos. O espaço usado aparece na tela de takes.
- **Bloqueio de tela:** se a tela bloquear ou você trocar de app durante a gravação, a câmera para. O que foi gravado até ali fica salvo, e takes interrompidos são recuperados quando você abre o app de novo.
- **Barulho e música de fundo** atrapalham o reconhecimento. Um microfone de lapela ajuda bastante.

---

## Arquivos

```
teleprompter/
├── index.html            telas do app
├── css/styles.css        visual
├── js/
│   ├── app.js            liga tudo (roteiros, modos, gravação, ajustes, takes)
│   ├── text.js           prepara o texto (palavras, números por extenso, lembretes)
│   ├── matcher.js        o "cérebro": compara a fala com o roteiro
│   ├── prompter.js       desenha o texto, marca as palavras e faz a rolagem
│   ├── speech.js         reconhecimento de voz (offline e do navegador)
│   ├── camera.js         câmera e microfone
│   ├── recorder.js       gravação dos takes (salva a cada segundo)
│   ├── storage.js        roteiros, ajustes e takes no aparelho
│   └── diag.js           tela "Testar este aparelho"
├── vendor/vosk.js        biblioteca de reconhecimento offline (Vosk)
├── models/pt/            modelo de voz em português (31 MB)
├── sw.js, manifest.webmanifest, icons/   instalação como app e uso offline
└── tests/                testes do "cérebro" (rode com: node --test tests/matcher.test.mjs)
```

Licenças das partes de terceiros: `vendor/LICENCAS.txt`.
