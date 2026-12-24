# OpenRig Unity (C#) Native Runtime

Zero-dependency pure C# runtime evaluator implementing the OpenRig v0.4.0 6-step Evaluation Pipeline (`ARCHITECTURE.md`), plus Unity `MonoBehaviour` player bridge and premultiplied-alpha tint shader (`OpenRigMesh.shader`).

## Run Offline Parity Verification (.NET 8)

```bash
dotnet run --project Tests/OpenRig.ParityRunner/OpenRig.ParityRunner.csproj
```

## Unity Integration

Add `runtimes/unity` as a local UPM package in Unity Package Manager (`com.openrig.runtime`). `Runtime/Core/*.cs` has zero `UnityEngine` dependencies.
