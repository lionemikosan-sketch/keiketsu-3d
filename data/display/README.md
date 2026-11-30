# 表示用のモデル

`garment.glb` は Acu361 の3D表示（site/display/garment.glb、MIT ライセンス）から写した、骨盤を覆う下着のモデル。
表示のためだけに使う。下着の下にある経穴と経脈の線は、アプリでは下着の表面に持ち上げて描く（データの座標は変えない）。
出典: https://github.com/Elwyn921/Acu361 （コミット f5cd195）

`eyes.glb` は、皮膚のモデルの目のくぼみが怖く見えないように重ねる眼球（強膜・虹彩・水晶体）。Acu361 の神経・感覚器の層（data/body/nerve.glb、Z-Anatomy、もとは BodyParts3D。CC BY-SA 4.0）から `tools/make_eyes.py` で取り出した。座標はそのまま。

皮膚（Acu361 の skin.glb）には頭のてっぺんと側頭に小さな穴が3つある。表示用の皮膚だけ、`tools/build_app.py` の `patch_skin_holes` で穴をふさいでから圧縮する（まわりの皮膚に当てはめた2次の曲面に沿って三角形を足す。途中のファイルは data/build/skin_display.glb で、リポジトリには入れない）。経穴の位置や線の計算は、もとの皮膚のまま。
