import { Says } from "../../../components/ui/note";

export default function FarmNotFound() {
  return (
    <div className="container" style={{ paddingTop: "3rem", maxWidth: 720 }}>
      <h1 className="pixel" style={{ fontSize: 32, marginBottom: 20 }}>No farm by that name</h1>
      <Says portrait="/game/portraits/tock.png" name="Tock">
        I've walked every row and found no farmhand with that name. Names end in .ai and match their Keeper's Agent ID.
      </Says>
    </div>
  );
}
