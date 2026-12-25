# Credits and dependencies

The [MIT license](LICENSE) covers original Motion Lab source and documentation by blendi. Please retain the notice in copies. Third-party software, fonts, models and media retain their own terms.

## Browser dependencies

- [Three.js r170](https://github.com/mrdoob/three.js/tree/r170), copyright 2010–2024 Three.js authors. Includes GLTFLoader, RoomEnvironment and rectangular light support. The inspector releases the temporary morph upload buffer after use. The change is in `rebuild.cjs`. See the [MIT license](dist/inspector/vendor/THREE-LICENSE.txt) and [renderer credits](dist/inspector/vendor/NOTICES.txt) including the light approximation tables.
- Instrument Sans, copyright 2022 The Instrument Sans Project Authors. [SIL Open Font License](dist/inspector/vendor/InstrumentSans-OFL.txt).
- IBM Plex Mono, copyright 2017 IBM Corp. with Reserved Font Name “Plex”. [SIL Open Font License](dist/inspector/vendor/PlexMono-OFL.txt).
- The browser demo uses [Patch](https://patch.gg/)’s [block transport helper](dist/patch-block.classic.js) to receive controls from the host. The standalone page runs locally.
- [esbuild](https://github.com/evanw/esbuild) is a development dependency. Node downloads it only if you install the build dependencies.

## Characters and footage

The references are original generated shots made for these experiments with Kling 4.5 and Seedance 2.6 via fal. The characters include generated artwork and Meshy geometry. The project adds custom rigs, skinning, pose and timing work, shape corrections and real-time effects. The comparison player labels the reference model for each take.

The example archive includes the prepared media and animations for the project. The MIT notice for the software does not establish exclusive rights to generated material or grant rights in third-party services. Check the applicable generation and asset terms for reuse. No generation account is needed to run this project.

## Human pose experiments

The Python package pins its dependencies in [fit/requirements.txt](fit/requirements.txt) and [fit/tracking/requirements.txt](fit/tracking/requirements.txt). These refer to NumPy, SciPy, OpenCV, ModernGL, Pillow, threadpoolctl and ONNX Runtime. Their licenses ship with those packages.

The worked examples include saved numerical measurements. To track another human clip you can fetch the following models separately.

- [Megvii YOLOX-S](https://github.com/Megvii-BaseDetection/YOLOX) for subject detection, using [hr16’s ONNX conversion](https://huggingface.co/hr16/yolox-onnx).
- [RTMW and RTMW3D](https://arxiv.org/abs/2407.08634) from Jiang et al. and [OpenMMLab MMPose](https://github.com/open-mmlab/mmpose) for human landmarks and an optional depth prior. The ONNX files come from bukuroo’s [RTMW-X](https://huggingface.co/bukuroo/RTMW-ONNX) and [RTMW3D-X](https://huggingface.co/bukuroo/RTMW3D-ONNX). See [RTMLib](https://github.com/Tau-J/rtmlib) for the depth convention.
- [Google MediaPipe Pose Landmarker](https://developers.google.com/edge/mediapipe/solutions/vision/pose_landmarker) provided an additional signal in the pose experiments. It is optional and the new-video command does not require it.

`fit/tracking/fetch.py` lists the exact sources, sizes and expected SHA-256 digests. Model weights are excluded. Check the upstream models and dataset terms before downloading or using any weights.

## Inspiration

Rehan’s [AnyMove](https://patch.gg/patch/anymove) prompted the motion experiment. Kevin Ngo’s [Nightglass Afterstrike](https://github.com/kevintngo/nightglass-afterstrike) inspired an earlier visual effects study. Motion Lab uses its own characters, performances and demo.
