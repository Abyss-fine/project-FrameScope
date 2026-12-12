import { apiRequest } from '../services/api.js';
import { createSearchCombobox } from './search-combobox.js';

const formFactor=(value,kind)=>({
  Desktop:kind==='cpu'?'Настольный':'Настольная',
  Mobile:kind==='cpu'?'Ноутбучный':'Ноутбучная',
  'Desktop, Mobile':'Настольная / ноутбучная',
  'Desktop/Mobile':'Настольная / ноутбучная',
  Unknown:''
}[value]??value??'');
export function createHardwareCombobox({kind,label,onChange}){
  return createSearchCombobox({
    name:kind,label,onChange,allowManual:true,
    placeholder:kind==='cpu'?'Например, Ryzen 5 5600':'Например, RTX 4070',
    optionHint:item=>formFactor(item.form_factor,kind),
    loadOptions:(query,signal)=>apiRequest('/hardware/'+(kind==='cpu'?'cpus':'gpus')+'?'+new URLSearchParams({search:query,limit:25}),{signal})
  });
}
