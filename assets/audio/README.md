# Sons do jogo

O jogo usa o mesmo catálogo de sons em Android, iOS e web. Para trocar qualquer motor ou a buzina, edita [sounds.ts](./sounds.ts).

O campo `engineVolume` controla o volume dos motores de todos os carros. O valor predefinido é `0.26`, numa escala de `0` a `1`.

## Usar os teus sons

1. Coloca os teus ficheiros nesta pasta. Usa nomes novos e o formato WAV PCM.
2. Em `sounds.ts`, troca o caminho de `coast` para o som com o pedal solto e o de `power` para o som a acelerar. Se tiveres uma só gravação, usa apenas `coast`, por exemplo `jeep: { coast: require('./meu-jeep.wav') }`. Para a buzina, troca o caminho de `horn`.
3. Guarda e reinicia o Expo com `npm start -- --clear`. Para uma versão distribuída, inclui os ficheiros numa nova build ou atualização.

Mantém os nomes dos veículos e escreve o caminho completo dentro de cada `require(...)` para o Metro o incluir na aplicação. O áudio funciona offline depois de carregado.

Para os motores, escolhe trechos de rotação estável que possam repetir sem estalidos. As duas gravações devem soar à mesma rotação quando as ouves à velocidade normal. O apêndice 2 do guia de áudio de Wreckfest explica como preparar estes excertos. [Guia de áudio de Wreckfest](https://www.audiokinetic.com/media/blog/LoopBasedCarEngineDesign/vehicle_audio_modding_guide_for_wreckfest-Wwise2019_2_9.pdf)

Cada carro toca uma gravação de cada vez. Ao carregar ou aliviar o pedal, a gravação anterior chega ao silêncio antes de entrar a seguinte. A passagem de mudança baixa o volume e o tom da gravação que já está a tocar.

Na gama normal há quatro mudanças para a frente. Na reduzida há duas. Para subir uma mudança, o carro precisa de ganhar velocidade e de passar pelo menos 5,5 segundos a acelerar nessa relação. Ao recuar, o motor usa uma única relação e sobe suavemente de tom até à velocidade máxima de marcha-atrás. A buzina também usa um loop e o tom acompanha a duração da pressão no botão.

## Gravações incluídas

Podes ouvir um arranque em reta com as três passagens de mudança, seguido de um alívio do acelerador, nesta [amostra do Vale Rally](./previews/vale-rally.wav).

Cada par `-coast.wav` e `-power.wav` usa excertos da mesma gravação de campo. Os ficheiros contêm som contínuo a rotação estável, para que as passagens de mudança aconteçam durante a condução. Os quatro autores disponibilizaram os originais sob CC0.

- **Serra 4×4** — Honda Civic de 2012, gravado por thepodcastdoctor. [Honda Engine Start and Rev](https://freesound.org/people/thepodcastdoctor/sounds/487553/)
- **Rocha Crawler** — motor V8, gravado por overmedium. [V8 Engine Rev](https://freesound.org/people/overmedium/sounds/651534/)
- **Vale Rally** — escape de um Subaru Impreza WRX de 2003, gravado por ulose2piranha. [WRX – Exhaust Sounds](https://freesound.org/people/ulose2piranha/sounds/273334/)
- **Serra GT3** — Toyota Supra turbo em banco de potência, gravado por editboy23. [Import Car Revs on Chassis Dyno with Turbo](https://freesound.org/people/editboy23/sounds/496171/)

O comando `npm run audio:generate` sobrescreve `horn.wav` e os sons sintetizados alternativos `engine-jeep.wav`, `engine-crawler.wav`, `engine-rally.wav` e `engine-gt3.wav`. Com `-- --engines-only` regenera apenas esses quatro motores. Os testes de áudio verificam os ficheiros distribuídos com o jogo.
