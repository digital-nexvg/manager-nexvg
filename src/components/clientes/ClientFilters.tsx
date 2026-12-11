import type { ClientFilters as ClientFiltersValue } from '../../utils/clientFilters';

type Props = {
  value: ClientFiltersValue;
  segments: string[];
  onChange: (value: ClientFiltersValue) => void;
};

export function ClientFilters({ value, segments, onChange }: Props) {
  return (
    <div className="manager-filters">
      <label className="manager-filters__search">
        <span>Pesquisar</span>
        <input
          type="search"
          value={value.search}
          placeholder="Empresa, responsável ou contato"
          onChange={(event) => onChange({ ...value, search: event.target.value })}
        />
      </label>
      <label>
        <span>Situação</span>
        <select value={value.status} onChange={(event) => onChange({ ...value, status: event.target.value as ClientFiltersValue['status'] })}>
          <option value="all">Todas</option>
          <option value="active">Ativos</option>
          <option value="new">Novos</option>
          <option value="waiting-entry">Aguardando entrada</option>
          <option value="inactive">Inativos</option>
        </select>
      </label>
      <label>
        <span>Tipo</span>
        <select value={value.billingType} onChange={(event) => onChange({ ...value, billingType: event.target.value as ClientFiltersValue['billingType'] })}>
          <option value="all">Todos</option>
          <option value="monthly">Mensalistas</option>
          <option value="hybrid">Híbridos</option>
        </select>
      </label>
      <label>
        <span>Segmento</span>
        <select value={value.segment} onChange={(event) => onChange({ ...value, segment: event.target.value })}>
          <option value="">Todos</option>
          {segments.map((segment) => <option key={segment} value={segment}>{segment}</option>)}
        </select>
      </label>
      <label>
        <span>Ordenar por</span>
        <select value={value.order} onChange={(event) => onChange({ ...value, order: event.target.value as ClientFiltersValue['order'] })}>
          <option value="newest">Cadastro mais recente</option>
          <option value="oldest">Cadastro mais antigo</option>
          <option value="name">Nome A–Z</option>
        </select>
      </label>
    </div>
  );
}
