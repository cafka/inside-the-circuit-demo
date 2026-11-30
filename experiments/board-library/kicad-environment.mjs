import fs from 'node:fs';
import path from 'node:path';

// Explicit installation settings are inherited by every conversion subprocess.
// Library paths describe the tool installation, never a particular board.
export function configureKiCadEnvironment(env=process.env){
 const cli=env.ITC_KICAD_CLI;
 if(!cli)return {status:'PATH_lookup',executable:'kicad-cli'};
 if(!path.isAbsolute(cli)||!fs.existsSync(cli))throw Error('ITC_KICAD_CLI_must_reference_an_existing_absolute_executable');
 const share=path.resolve(path.dirname(cli),'../share/kicad');
 for(const [key,folder] of [['ITC_KICAD_MODEL_DIR','3dmodels'],['ITC_KICAD_FOOTPRINT_DIR','footprints']]){
  if(!env[key]&&fs.existsSync(path.join(share,folder)))env[key]=path.join(share,folder);
 }
 return {status:'configured',executable:cli,modelsAvailable:!!env.ITC_KICAD_MODEL_DIR&&fs.existsSync(env.ITC_KICAD_MODEL_DIR),footprintsAvailable:!!env.ITC_KICAD_FOOTPRINT_DIR&&fs.existsSync(env.ITC_KICAD_FOOTPRINT_DIR)};
}
