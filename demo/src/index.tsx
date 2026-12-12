import { Composition, registerRoot } from "remotion";
import { Demo, type Cut } from "./demo";
import manifest from "../work/manifest.json";

const cuts: Cut[] = manifest;

registerRoot(() => (
  <>
    {cuts.map((cut) => (
      <Composition
        key={cut.id}
        id={cut.id}
        component={Demo}
        defaultProps={{ cut }}
        durationInFrames={cut.length}
        fps={30}
        width={1920}
        height={1080}
      />
    ))}
  </>
));
