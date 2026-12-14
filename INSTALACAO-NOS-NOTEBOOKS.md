# Instalar nos notebooks do evento

O instalador **não é assinado digitalmente**. A distribuição é feita com o **Controle Inteligente
de Aplicativo desativado** nos notebooks do evento — é o passo 2 deste guia, e a ordem dele
importa.

Leve no pendrive:

```
CredenciamentoEmpreenda-Setup-1.0.0.exe
ferramentas\
  VERIFICAR NOTEBOOK.bat
  verificar-notebook.ps1
```

> O arquivo mantém sempre o mesmo nome e a mesma versão. Cada build novo **sobrescreve** este
> mesmo instalador, então leve sempre o mais recente da pasta `release`.

---

## 1. Preparar o notebook

1. Instale o **driver da impressora térmica**. Ele não vem no instalador.
2. Dois cliques em **`VERIFICAR NOTEBOOK.bat`**. Ele só lê informações — não instala nada e não
   altera configuração nenhuma.

Leia o **RESUMO** no fim. O item decisivo é o do Controle Inteligente de Aplicativo:

| O que aparece | O que fazer |
|---|---|
| `[ OK ] ... desligado` | **Pule para o passo 3.** |
| `[ OK ] ... nao existe nesta versao` | **Pule para o passo 3.** É Windows 10. |
| `[ AVISO ] ... MODO DE AVALIACAO` | Trate como ligado e siga o passo 2. |
| `[ IMPEDE ] ... LIGADO` | Siga o passo 2. |

O verificador também avisa sobre espaço em disco, versão do Windows, impressoras instaladas,
endereços de rede e firewall.

---

## 2. Desativar o Controle Inteligente de Aplicativo

Ele bloqueia programas sem assinatura digital e **não oferece "Executar assim mesmo"**. Não existe
liberar um aplicativo específico: a Microsoft não oferece lista de exceções.

**A ordem destes dois itens importa.** Invertê-los tira o caminho de volta.

### 2.1 Ligar os dados de diagnóstico opcionais

*Configurações → Privacidade e segurança → Diagnóstico e comentários → **Dados de diagnóstico
opcionais** (ligado)*

O Windows só deixa **religar** o Controle Inteligente se os dados de diagnóstico opcionais
estiverem ligados. Sem isso, desativar vira caminho sem volta e só a redefinição do Windows traz o
recurso de volta.

> Se o verificador disse *"dados de diagnóstico opcionais: LIGADOS"*, pule este item.

### 2.2 Desativar

*Configurações → Privacidade e segurança → Segurança do Windows → Controle de aplicativos e
navegador → **Controle inteligente de aplicativo** → Desativado*

Enquanto estiver desativado, o notebook fica com menos proteção. É uma decisão do dono da máquina.

---

## 3. Instalar

1. Se o arquivo veio de pendrive ou rede: botão direito → **Propriedades** → marcar
   **Desbloquear** → OK.
2. Dois cliques no instalador. Se aparecer *"O Windows protegeu o computador"* (SmartScreen, que é
   outro aviso), clique em **Mais informações → Executar assim mesmo**.
3. A instalação é por usuário, não pede senha de administrador e abre o aplicativo no fim.

Instalar por cima de uma instalação anterior **preserva** os cadastros, a planilha, a impressora
escolhida e os ajustes de rede — eles ficam fora da pasta de instalação.

---

## 4. Conferir

1. Em **Configurações**, confira o **Nome do evento** e o papel da estação em **Rede do evento**.
2. Selecione a impressora térmica e **imprima uma etiqueta de teste**. Confira no papel a escala e
   as margens.
3. Num Balcão, confirme que aparecem **Cadastro** e **Configurações**. Na Central,
   **Cadastro**, **Painel**, **Consulta** e **Configurações** — as três últimas pedem o PIN.

Se for usar a rede do evento, o [guia do operador](GUIA-DO-OPERADOR.md) traz a montagem da
Central e dos balcões, o atendimento e a exportação da planilha.
