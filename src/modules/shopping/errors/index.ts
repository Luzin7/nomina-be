import {
  BusinessRuleDomainError,
  ConflictDomainError,
  NotFoundDomainError,
  ServiceUnavailableDomainError,
} from '@shared/core/errors/DomainError';

export class ShoppingCheckoutConflictError extends ConflictDomainError {
  constructor() {
    super(
      'Já existe uma compra registrada com este identificador e conteúdo diferente.',
    );
  }
}

export class ShoppingCheckoutAlreadyExistsError extends ConflictDomainError {
  constructor() {
    super('Compra de mercado já registrada.');
  }
}

export class ShoppingTransactionAlreadyLinkedError extends ConflictDomainError {
  constructor() {
    super('Esta transação já está vinculada a outra compra de mercado.');
  }
}

export class ShoppingCheckoutNotFoundError extends NotFoundDomainError {
  constructor() {
    super('Compra de mercado não encontrada.');
  }
}

export class ShoppingProductNotFoundError extends NotFoundDomainError {
  constructor() {
    super('Produto não encontrado.');
  }
}

export class ShoppingCategoryRequiredError extends BusinessRuleDomainError {
  constructor() {
    super('Categoria Supermercado não encontrada no workspace.');
  }
}

export class ShoppingExistingTransactionInvalidError extends BusinessRuleDomainError {
  constructor(
    message = 'Transação existente inválida para vincular à compra de mercado.',
  ) {
    super(message);
  }
}

export class ShoppingPurchasedMonthMismatchError extends BusinessRuleDomainError {
  constructor(message = 'A data da compra não corresponde ao mês informado.') {
    super(message);
  }
}

export class ShoppingReferenceNotFoundError extends BusinessRuleDomainError {
  constructor() {
    super(
      'Uma referência da compra não está mais disponível. Atualize e tente novamente.',
    );
  }
}

export class ShoppingCheckoutPersistenceError extends ServiceUnavailableDomainError {
  constructor() {
    super('Não foi possível concluir o registro da compra de mercado.');
  }
}
