# Cofre para Android (APK)

Um app Android pequeno que abre o mesmo site do Cofre e acrescenta o que o navegador não consegue:
**ler as notificações dos apps de banco** e mandar o texto direto para a sua caixa **A conferir**.
Não depende de nenhum outro app, nem de Cloudflare. Tudo é gratuito: o GitHub gera o APK e o
Firebase guarda os dados, como já acontece no site.

- Quando o site é atualizado, o app mostra a versão nova sozinho (ele abre o site).
- Só é preciso instalar um APK novo quando esta pasta `android/` mudar, o que deve ser raro.
- O site continua funcionando igual no navegador, no computador e no iPhone.

## Como funciona

```
App do banco  →  notificação  →  Cofre (leitor de notificações)  →  Firestore users/{uid}/notificacoes
                                                                         ↓
                                     o Cofre (app ou site, quando aberto) aplica as regras de cada banco
                                                                         ↓
                                                                caixa "A conferir"
```

- O leitor só olha os apps que **você escolher** no Cofre (Config → Entrada automática).
- Notificação sem valor em R$ (propaganda, aviso) é ignorada e nem sai do celular.
- Sem internet, as notificações esperam numa fila no celular e são enviadas depois.
- O login Google é feito no navegador do celular (o Google não permite login dentro de apps desse tipo)
  e o app volta sozinho. A sessão fica guardada só dentro do app.

## Instalar no celular (uma vez)

1. No celular, abra **github.com/genesisgns91/financ-pessoais/releases** e toque na versão mais nova
   ("Cofre para Android"). Em **Assets**, toque em **Cofre.apk** para baixar.
2. Abra o arquivo baixado (pela notificação do download ou pelo app **Arquivos → Downloads**).
3. O Android vai pedir para **permitir instalar apps desta fonte** (do Chrome ou do app Arquivos).
   Toque em **Configurações**, ative **Permitir desta fonte**, volte e toque em **Instalar**.
4. Se aparecer um aviso do **Play Protect** dizendo que o app é desconhecido, toque em
   **Mais detalhes → Instalar mesmo assim**. É normal para apps instalados fora da Play Store.
5. Abra o **Cofre** e toque em **Entrar com Google**. O navegador abre: escolha sua conta e, no fim,
   toque em **Voltar para o app Cofre** se ele não voltar sozinho.

## Liberar a leitura de notificações

1. No Cofre: **Config → Entrada automática → Notificações dos bancos (app Android)**.
2. Toque em **Escolher apps**, marque os seus bancos (ex.: Itaú, Caixa, PicPay, Mercado Pago, 99,
   Ticket, Bradesco) e toque em **Salvar**.
3. Toque em **Liberar acesso**, ative o **Cofre** na lista e confirme.

**Se o Android disser "Configuração restrita"** (Android 13 ou mais novo, porque o app não veio da Play Store):

1. No Cofre, toque em **Informações do app** (ou: Configurações do Android → Apps → Cofre).
2. Toque no menu **⋮** no canto de cima da tela → **Permitir configurações restritas** e confirme
   (pode pedir a senha ou a digital).
   - Se o menu ⋮ não aparecer, tente primeiro ativar o acesso uma vez (para o aviso aparecer) e
     volte a esta tela. Em alguns aparelhos Samsung o caminho é o mesmo, em **Configurações → Aplicativos → Cofre**.
3. Volte ao Cofre e toque em **Liberar acesso** de novo. Agora o botão de ativar funciona.

4. Toque em **Enviar teste**: em alguns segundos aparece "Compra de R$ 1,23 em TESTE DO COFRE" em
   **A conferir** (pode descartar).

Dica: para o leitor não ser desligado pelo Android, deixe o Cofre **sem restrição de bateria**
(Configurações → Apps → Cofre → Bateria → Sem restrições). Em aparelhos Xiaomi, Samsung e Motorola
isso faz diferença.

## Atualizar o app

O site atualiza sozinho. Quando sair um APK novo (só se a pasta `android/` mudar), baixe o
`Cofre.apk` mais novo em Releases e instale por cima: os dados e as permissões continuam.

## Para quem mantém o projeto

- O APK é gerado pela Action **App Android** (`.github/workflows/android.yml`) a cada mudança em
  `android/` que entra no `main`, e publicado em **Releases** como `Cofre.apk`. Também dá para
  rodar manualmente em **Actions → App Android → Run workflow**.
- **Chave de assinatura (importante):** para um APK novo instalar por cima do antigo, todos precisam
  ser assinados com a mesma chave. Ela fica em dois segredos do repositório
  (**Settings → Secrets and variables → Actions → New repository secret**):
  - `COFRE_KEYSTORE_BASE64`: o arquivo da chave (`.p12`) em base64;
  - `COFRE_KEYSTORE_PASSWORD`: a senha dela (alias `cofre`).
  Sem os segredos, o APK sai com uma chave temporária e, para atualizar, é preciso desinstalar antes.
  Para criar uma chave: `keytool -genkeypair -storetype PKCS12 -keystore cofre.p12 -alias cofre -keyalg RSA -keysize 2048 -validity 11000`
  e depois `base64 -w0 cofre.p12`. Guarde uma cópia: sem ela, não dá para atualizar por cima.
- Endereço do site: padrão `https://genesisgns91.github.io/financ-pessoais/`. Para outro endereço,
  crie a variável `COFRE_URL` em **Settings → Secrets and variables → Actions → Variables**.
  O domínio precisa estar autorizado no Firebase (Authentication → Settings → Authorized domains).
- Quem fizer um fork para uso próprio troca o `applicationId` em `android/app/build.gradle` e o
  `PACOTE_ANDROID` no `js/app.js` (os dois precisam ser iguais).
- Código: `MainActivity` (WebView, voltar, arquivos, voz), `Ponte` (funções `window.CofreAndroid`
  usadas pelo site), `LeitorNotificacoes` (serviço do Android) e `Envio` (fila e envio ao Firestore
  pela API REST, com a sessão do site).
