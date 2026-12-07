# 足跡チェッカー（開発版）

Minecraft Java Edition のワールドフォルダをブラウザ内で読み込む、GitHub Pages向けの静的Webアプリです。

## 現在の実装（第1段階）

- ワールドフォルダの選択
- `region` / `poi` フォルダ内の `.mca` ファイル検出
- オーバーワールド、ネザー、エンド、名前空間付きディメンションの分類
- ファイル数・サイズ・ファイル名の表示
- ファイル種別・ファイル名による絞り込み
- ワールドデータをサーバーに送信しないブラウザ内処理

## ローカルでの確認

`index.html` を Chrome または Microsoft Edge で開いてください。
フォルダ選択API（`showDirectoryPicker`）は HTTPS または localhost などのセキュアコンテキストで利用できます。GitHub PagesはHTTPSなので利用できます。

ブラウザが `showDirectoryPicker` に対応しない場合は、フォルダ選択の代替方式を使用します。

## GitHub Pagesへの公開

1. GitHubで新しいリポジトリを作成します（例：`footprint-checker`）。
2. `index.html`、`style.css`、`app.js`、`README.md` をリポジトリ直下にアップロードします。
3. リポジトリの **Settings → Pages** を開きます。
4. **Deploy from a branch** を選び、公開元を `main` ブランチ、`/(root)` に設定します。
5. 保存後、表示されたURLにアクセスします。

## 次の開発段階

第2段階では `.mca` のリージョンヘッダーとチャンクNBTを解析し、チャンクごとの生成状態を取得します。
