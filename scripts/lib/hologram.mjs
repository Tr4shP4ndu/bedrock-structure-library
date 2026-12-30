import { strFromU8, strToU8 } from "fflate";

const TEXTURE = "textures/holoprint/entity/hologram_opacity_0.7.png";
const json = (value) => strToU8(JSON.stringify(value));

/** Copies a model, swapping east and west within a structure of the given width. HoloPrint models run toward negative x. */
export function mirrorModel(geo, width) {
  const flipX = ([x, y, z]) => [-16 * (width - 1) - x + 0, y, z];
  return {
    ...geo,
    description: { ...geo.description, identifier: `${geo.description.identifier}_mirrored` },
    bones: geo.bones.map((bone) => {
      const mesh = bone.poly_mesh;
      if (!mesh?.positions) return bone;
      return {
        ...bone,
        poly_mesh: {
          ...mesh,
          positions: mesh.positions.map(flipX),
          normals: mesh.normals.map(([x, y, z]) => [-x + 0, y, z]),
          polys: mesh.polys.map((face) => [...face].reverse()), // keeps faces pointing outward
        },
      };
    }),
  };
}

/** Turns HoloPrint's armor stand hologram into resource files for the bench's own hologram entity. */
export function benchResourceFiles(generated, structures) {
  const source = JSON.parse(strFromU8(generated["models/entity/holoprint.hologram.geo.json"]));
  const geometries = structures.map((_, i) => {
    const geo = source["minecraft:geometry"].find((g) => g.description.identifier === `geometry.holoprint.hologram_${i}`);
    if (!geo) throw new Error(`HoloPrint made no model for structure ${i}`);
    return { ...geo, description: { ...geo.description, identifier: `geometry.slib.hologram_${i}` } };
  });
  const models = [...geometries, ...geometries.map((geo, i) => mirrorModel(geo, structures[i].size[0]))];
  if (!generated[TEXTURE]) throw new Error(`HoloPrint made no texture at ${TEXTURE}`);

  // Show every layer when slib:layer is -1, otherwise only the chosen one.
  const maxHeight = Math.max(...structures.map((s) => s.size[1]));
  const bones = {
    // Cancels the entity's own facing. HoloPrint models point the opposite way, hence 180.
    hologram_alignment_wrapper: { rotation: [0, "180 + 90 * q.property('slib:rotation') - q.body_y_rotation", 0] },
  };
  for (let y = 0; y < maxHeight; y++) {
    bones[`l_${y}`] = { scale: `(q.property('slib:layer') < 0 || q.property('slib:layer') == ${y}) ? 1 : 0` };
  }

  return {
    "models/entity/slib_hologram.geo.json": json({ format_version: source.format_version, "minecraft:geometry": models }),
    "textures/slib/hologram.png": generated[TEXTURE],
    "animations/slib_hologram.animation.json": json({
      format_version: "1.8.0",
      animations: { "animation.slib.hologram": { loop: true, bones } },
    }),
    "render_controllers/slib_hologram.json": json({
      format_version: "1.8.0",
      render_controllers: {
        "controller.render.slib.hologram": {
          arrays: { geometries: { "Array.models": models.map((_, i) => `Geometry.hologram_${i}`) } },
          geometry: `Array.models[q.property('slib:structure') + (q.property('slib:mirrored') ? ${geometries.length} : 0)]`,
          materials: [{ "*": "Material.default" }],
          textures: ["Texture.default"],
          ignore_lighting: true,
        },
      },
    }),
    "entity/slib_hologram.entity.json": json({
      format_version: "1.10.0",
      "minecraft:client_entity": {
        description: {
          identifier: "slib:hologram",
          materials: { default: "slib_hologram" },
          textures: { default: "textures/slib/hologram" },
          geometry: Object.fromEntries(models.map((g, i) => [`hologram_${i}`, g.description.identifier])),
          animations: { layers: "animation.slib.hologram" },
          scripts: { animate: ["layers"], should_update_bones_and_effects_offscreen: "1.0" },
          render_controllers: ["controller.render.slib.hologram"],
        },
      },
    }),
  };
}
