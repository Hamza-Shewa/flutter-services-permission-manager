import 'sheets.dart';

class ReasonSheet extends StatefulWidget {
  final ValueChanged<int>? onConfirm;
  const ReasonSheet({super.key, this.onConfirm});

  // Shows this sheet: an overlay helper, wherever it is called from.
  static Future<int?> show(BuildContext context, {ValueChanged<int>? onConfirm}) {
    return context.showSheet<int>(ReasonSheet(onConfirm: onConfirm));
  }

  @override
  State<ReasonSheet> createState() => _ReasonSheetState();
}

class _ReasonSheetState extends State<ReasonSheet> {
  @override
  Widget build(BuildContext context) => Container();
}

class DeliverySheet extends StatelessWidget {
  final ValueChanged<int>? onConfirm;
  const DeliverySheet({super.key, this.onConfirm});

  // Called by nobody.
  static Future<int?> show(BuildContext context, {ValueChanged<int>? onConfirm}) {
    return context.showSheet<int>(DeliverySheet(onConfirm: onConfirm));
  }

  @override
  Widget build(BuildContext context) => Container();
}
