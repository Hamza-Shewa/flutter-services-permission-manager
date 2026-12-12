import 'package:flutter/material.dart';

enum CardOperation { limit, disable, reset, cancel, replace, renew }

/// Builds its identifier from the operation it is given.
class OperationTile extends StatelessWidget {
  const OperationTile({super.key, required this.operation, required this.title, this.locked = false});

  final CardOperation operation;
  final String title;
  final bool locked;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      identifier: 'claims.operations.${operation.name}',
      child: InkWell(onTap: locked ? null : () {}, child: Text(title)),
    );
  }
}

/// Builds its identifier from a parameter and from its own state, so two instances may still differ.
class CounterTile extends StatefulWidget {
  const CounterTile({super.key, required this.operation});

  final CardOperation operation;

  @override
  State<CounterTile> createState() => _CounterTileState();
}

class _CounterTileState extends State<CounterTile> {
  final int serial = identityHashCode(Object());

  @override
  Widget build(BuildContext context) {
    return Semantics(
      identifier: 'claims.counters.${widget.operation.name}.$serial',
      child: InkWell(onTap: () {}, child: Text('$serial')),
    );
  }
}

class OperationsPage extends StatelessWidget {
  const OperationsPage({super.key, required this.physical, required this.frozen});

  final bool physical;
  final bool frozen;

  CardOperation next() => CardOperation.limit;

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        const OperationTile(operation: CardOperation.limit, title: 'Set limit'),
        // Whenever the first of these two is built, the second is there as well.
        if (physical) const OperationTile(operation: CardOperation.disable, title: 'Reset counter', locked: true),
        const OperationTile(operation: CardOperation.disable, title: 'Disable card'),
        const OperationTile(operation: CardOperation.replace, title: 'Replace card'),
        const OperationTile(operation: CardOperation.replace, title: 'Replace card again'),
        // Alternatives: one or the other.
        if (frozen)
          const OperationTile(operation: CardOperation.cancel, title: 'Unfreeze')
        else
          const OperationTile(operation: CardOperation.cancel, title: 'Freeze'),
        if (frozen) const OperationTile(operation: CardOperation.reset, title: 'Reset when frozen'),
        if (!frozen) const OperationTile(operation: CardOperation.reset, title: 'Reset when active'),
        // The value is computed, so nothing says the two calls give the same one:
        OperationTile(operation: next(), title: 'Next'),
        OperationTile(operation: next(), title: 'Next again'),
        const CounterTile(operation: CardOperation.renew),
        const CounterTile(operation: CardOperation.renew),
      ],
    );
  }
}
