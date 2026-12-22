# Where the app's fonts come from

Static files from upstream, byte for byte (S-38, DES-06). Each family is under
the SIL Open Font License 1.1, whose text goes into the app beside its fonts,
as clause 2 asks. The owner confirmed bundling them on 2026-12-21.

Archivo and Archivo Black publish no releases, so a commit is the version.
Archivo Black's `OFL.txt` has unresolved merge markers in it, so its licence
is taken from `LICENSE.md`, which holds the same licence. The Plex files are in
the zip, under `ibm-plex-mono/fonts/complete/ttf/` and `ibm-plex-mono/`.

`test/ios/fonts.node.test.ts` holds the folder to this table.

| file | version | SHA-256 | source |
| --- | --- | --- | --- |
| Archivo-Regular.ttf | 2.001 | 59fbfd8a9bb41301bfe950e7b097fd42d52af224a07761e2c1b2c959a4c9cf9a | <https://raw.githubusercontent.com/Omnibus-Type/Archivo/211127690e8ff106c36c935f7e5e697114cff103/fonts/ttf/Archivo-Regular.ttf> |
| Archivo-SemiBold.ttf | 2.001 | 6598b6ed816158767a7633bdfb01d78daf54cab4cd4d9d3cc0cfd995f4723083 | <https://raw.githubusercontent.com/Omnibus-Type/Archivo/211127690e8ff106c36c935f7e5e697114cff103/fonts/ttf/Archivo-SemiBold.ttf> |
| Archivo-Bold.ttf | 2.001 | 951a0ebab63b1bb0d90a26c27625bda803d570dace3851fa2f1eea65852d8983 | <https://raw.githubusercontent.com/Omnibus-Type/Archivo/211127690e8ff106c36c935f7e5e697114cff103/fonts/ttf/Archivo-Bold.ttf> |
| Archivo-ExtraBold.ttf | 2.001 | 9fff67922ae2bc376a9e5c6d644eebf8c5b17f62a0f38e5f016e4b7e3903662f | <https://raw.githubusercontent.com/Omnibus-Type/Archivo/211127690e8ff106c36c935f7e5e697114cff103/fonts/ttf/Archivo-ExtraBold.ttf> |
| Archivo-OFL.txt | – | 108b4e57c9c796d3d38d0428ca7ee39de47ad93187302718d9b2d8864b9b716b | <https://raw.githubusercontent.com/Omnibus-Type/Archivo/211127690e8ff106c36c935f7e5e697114cff103/OFL.txt> |
| ArchivoBlack-Regular.ttf | 1.101 | 3cdaf0609a90ce679499407fc7761f3adb5ae8d3c3237249c2d11f5f095eda7d | <https://raw.githubusercontent.com/Omnibus-Type/ArchivoBlack/30a0eb7112a7b84e45f922c70bf53644dbfb0c74/fonts/ttf/ArchivoBlack-Regular.ttf> |
| ArchivoBlack-OFL.txt | – | ef7269860e6475933949d738aec154245c3c1ec3ddb6a7637d9067e697c2ffbd | <https://raw.githubusercontent.com/Omnibus-Type/ArchivoBlack/30a0eb7112a7b84e45f922c70bf53644dbfb0c74/LICENSE.md> |
| IBMPlexMono-Regular.ttf | 2.005 | 7c6fbddca4b700be918f5f6183d9bd4464fa427fe435f0b480d77fe2bb8c5a43 | <https://github.com/IBM/plex/releases/download/%40ibm%2Fplex-mono%402.5.0/ibm-plex-mono.zip> |
| IBMPlexMono-Medium.ttf | 2.005 | 98fbd727aae340b236955879dabed4d991aac9e8e90b3b2a67ce4a59221cc97c | <https://github.com/IBM/plex/releases/download/%40ibm%2Fplex-mono%402.5.0/ibm-plex-mono.zip> |
| IBMPlexMono-OFL.txt | – | 7e6b2818edbd8f6a01ae80641cc8f16a51080d08fb4e532be3a0b6f74adb07da | <https://github.com/IBM/plex/releases/download/%40ibm%2Fplex-mono%402.5.0/ibm-plex-mono.zip> |
